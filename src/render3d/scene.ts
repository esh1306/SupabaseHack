// Three.js 3D renderer for the fight scene. Owns its own WebGL canvas placed
// behind the 2D HUD canvas. Sim stays in fight.ts — this is pure presentation.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { drawPortrait } from '../characters';
import type { FighterCfg } from '../data';
import type { Fight, Fighter } from '../fight';

const W = 1280, H = 720;
const worldX = (x: number) => (x - 640) / 100;
const worldY = (y: number) => (600 - y) / 100; // FLOOR_Y=600

function hex(c: string) { return new THREE.Color(c); }

// ---------- head texture: faces/<id>[ _hit|_win].png or procedural ----------
const faceTexCache = new Map<string, THREE.CanvasTexture>();
interface FaceTex { tex: THREE.Texture; key: THREE.Color; hasKey: boolean }

function keyFromImage(img: HTMLImageElement): THREE.Color {
  const c = document.createElement('canvas'); c.width = c.height = 16;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data;
  // average the two top corners (background colour)
  let r = 0, gg = 0, b = 0, n = 0;
  for (const [x0] of [[0], [12]] as const) {
    for (let y = 0; y < 4; y++) for (let x = x0; x < x0 + 4; x++) {
      const i = (y * 16 + x) * 4;
      r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++;
    }
  }
  return new THREE.Color(r / n / 255, gg / n / 255, b / n / 255);
}

function loadFace(path: string, cb: (f: FaceTex) => void, fallback?: string) {
  const img = new Image();
  img.onload = () => {
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    cb({ tex, key: keyFromImage(img), hasKey: true });
  };
  img.onerror = () => { if (fallback && fallback !== path) loadFace(fallback, cb); };
  img.src = path;
}

function proceduralFace(cfg: FighterCfg): FaceTex {
  let cached = faceTexCache.get(cfg.id);
  if (!cached) {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d')!;
    drawPortrait(g as unknown as CanvasRenderingContext2D, cfg, 256, 256, 205, 0, false);
    cached = new THREE.CanvasTexture(c);
    cached.colorSpace = THREE.SRGBColorSpace;
    cached.anisotropy = 8;
    faceTexCache.set(cfg.id, cached);
  }
  return { tex: cached, key: new THREE.Color(0, 0, 0), hasKey: false };
}

// ---------- shared robot asset ----------
let robotProto: { scene: THREE.Group; clips: THREE.AnimationClip[]; height: number } | null = null;
let robotLoading: Promise<void> | null = null;
function loadRobot(): Promise<void> {
  if (robotLoading) return robotLoading;
  robotLoading = new Promise((resolve) => {
    new GLTFLoader().load('models/RobotExpressive.glb', (g) => {
      const box = new THREE.Box3().setFromObject(g.scene);
      robotProto = { scene: g.scene, clips: g.animations, height: box.max.y - box.min.y };
      resolve();
    }, undefined, () => resolve()); // resolve anyway → rigs fall back to capsule
  });
  return robotLoading;
}

// ---------- per-fighter rig ----------
class Rig {
  group = new THREE.Group();
  mixer: THREE.AnimationMixer | null = null;
  actions = new Map<string, THREE.AnimationAction>();
  current: THREE.AnimationAction | null = null;
  head!: THREE.Mesh;
  headBone: THREE.Object3D | null = null;
  wob = 0; wobV = 0;
  claws: THREE.Group[] = [];
  mats: THREE.MeshStandardMaterial[] = [];
  flashCol = new THREE.Color(0, 0, 0);
  cfg: FighterCfg;
  t = 0;
  faces: Partial<Record<'base' | 'hit' | 'win', FaceTex>> = {};

  constructor(cfg: FighterCfg) {
    this.cfg = cfg;
    this.group.rotation.order = 'YXZ';
    this.buildBody();
    this.buildHead();
    this.buildProp();
  }

  buildBody() {
    if (robotProto) this.buildRobot(); else this.buildCapsule();
  }

  buildRobot() {
    const model = skeletonClone(robotProto!.scene) as THREE.Group;
    const targetH = 2.1;
    const s = targetH / robotProto!.height;
    model.scale.setScalar(s);
    const outfit = hex(this.cfg.outfit), accent = hex(this.cfg.accent);
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        m.castShadow = true;
        const src = m.material as THREE.MeshStandardMaterial;
        const mat = src.clone();
        const n = (mat.name || '').toLowerCase();
        if (n.includes('main') || n.includes('body')) {
          mat.color.copy(outfit).lerp(new THREE.Color(1, 1, 1), 0.12); // lighten so bodies read
          mat.roughness = this.cfg.look.leather ? 0.12 : 0.45;
          mat.metalness = this.cfg.look.leather ? 0.6 : 0.25;
          mat.envMapIntensity = this.cfg.look.leather ? 2.0 : 1.2;
        } else if (n.includes('grey') || n.includes('second')) {
          mat.color.copy(accent).lerp(new THREE.Color(1, 1, 1), 0.3);
          mat.envMapIntensity = 1.2;
        }
        this.mats.push(mat);
        m.material = mat;
      }
      if ((o as THREE.Bone).isBone && /head/i.test(o.name)) this.headBone = o;
    });
    // hide robot's own head
    if (this.headBone) this.headBone.scale.setScalar(0.001);
    this.mixer = new THREE.AnimationMixer(model);
    for (const c of robotProto!.clips) this.actions.set(c.name, this.mixer.clipAction(c));
    this.play('Idle', 0);
    this.group.add(model);
  }

  buildCapsule() {
    const mat = new THREE.MeshStandardMaterial({ color: hex(this.cfg.outfit), roughness: 0.4, metalness: 0.3 });
    this.mats.push(mat);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 1.1, 6, 12), mat);
    body.position.y = 1.0; body.castShadow = true;
    this.group.add(body);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), new THREE.MeshStandardMaterial({ color: 0xffffff }));
    eye.position.set(0.12, 1.7, 0.26); this.group.add(eye);
    const eye2 = eye.clone(); eye2.position.x = -0.12; this.group.add(eye2);
  }

  buildHead() {
    const f0 = proceduralFace(this.cfg);
    this.faces.base = f0;
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        map: { value: f0.tex },
        keyColor: { value: f0.key },
        useKey: { value: f0.hasKey ? 1 : 0 },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform sampler2D map; uniform vec3 keyColor; uniform float useKey;
        varying vec2 vUv;
        void main(){
          vec4 c = texture2D(map, vUv);
          vec2 p = (vUv - 0.5) * 2.0;
          float d = length(p);
          float mask = 1.0 - smoothstep(0.78, 0.97, d);
          float keyA = 1.0;
          if (useKey > 0.5) {
            float kd = distance(c.rgb, keyColor);
            keyA = smoothstep(0.10, 0.26, kd);
          }
          float a = c.a * mask * keyA;
          if (a < 0.02) discard;
          gl_FragColor = vec4(c.rgb, a);
        }`,
    });
    this.head = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), mat);
    this.head.renderOrder = 5;
    this.group.add(this.head);
    // real photo face + expression variants if present (try id then first name)
    const first = this.cfg.name.split(' ')[0].toLowerCase();
    const tryPaths = (base: string, cb: (f: FaceTex) => void) =>
      loadFace(`faces/${this.cfg.id}${base}.png`, cb, `faces/${first}${base}.png`);
    tryPaths('', (f) => { this.faces.base = f; this.applyFace('base'); });
    tryPaths('_hit', (f) => { this.faces.hit = f; });
    tryPaths('_win', (f) => { this.faces.win = f; });
  }

  applyFace(kind: 'base' | 'hit' | 'win') {
    const f = this.faces[kind] ?? this.faces.base;
    if (!f) return;
    const m = this.head.material as THREE.ShaderMaterial;
    m.uniforms.map.value = f.tex;
    m.uniforms.keyColor.value = f.key;
    m.uniforms.useKey.value = f.hasKey ? 1 : 0;
  }

  buildProp() {
    const g = this.group;
    switch (this.cfg.id) {
      case 'jensen': { // crab claws: forearm + two bent pincer halves forming a V
        this.claws = [];
        const mat = new THREE.MeshStandardMaterial({ color: 0xff3300, roughness: 0.25, metalness: 0.15, emissive: 0x551100, emissiveIntensity: 0.6 });
        for (const side of ['HandL', 'HandR']) {
          const claw = new THREE.Group();
          const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.42, 8), mat);
          arm.rotation.z = -Math.PI / 2; arm.position.x = 0.18;
          const palm = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), mat);
          palm.position.x = 0.42; palm.scale.set(1.1, 0.9, 0.9);
          const mkPincer = (up: boolean) => {
            const p = new THREE.Group(); p.position.set(0.48, up ? 0.06 : -0.06, 0);
            const base = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.3, 8), mat);
            base.rotation.z = -Math.PI / 2 + (up ? -0.4 : 0.4); base.position.set(0.1, up ? 0.04 : -0.04, 0);
            const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.3, 8), mat);
            tip.rotation.z = -Math.PI / 2 + (up ? 0.45 : -0.45); tip.position.set(0.28, up ? 0.12 : -0.12, 0);
            p.add(base, tip); return p;
          };
          const top = mkPincer(true), bot = mkPincer(false);
          claw.add(arm, palm, top, bot);
          claw.userData = { top, bot };
          const bone = this.findBone(side);
          if (bone) { claw.position.set(0.05, 0, 0); bone.add(claw); }
          else { claw.position.set(side === 'HandL' ? -0.55 : 0.55, 1.0, 0.1); g.add(claw); }
          this.claws.push(claw);
        }
        break;
      }
      case 'altmode': { // glowing brain orb
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 16),
          new THREE.MeshStandardMaterial({ color: 0x10a9a0, emissive: 0x10a9a0, emissiveIntensity: 2 }));
        orb.position.set(0.55, 1.85, 0);
        orb.name = 'orb';
        g.add(orb);
        break;
      }
      case 'bozos': { // cardboard box on back
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.4),
          new THREE.MeshStandardMaterial({ color: 0xc98f3f, roughness: 0.9 }));
        box.position.set(0, 1.5, -0.4); box.rotation.z = 0.2; box.castShadow = true;
        g.add(box);
        break;
      }
      case 'tim': { // monitor stand held
        const grp = new THREE.Group();
        const alu = new THREE.MeshStandardMaterial({ color: 0xd5d9de, metalness: 0.9, roughness: 0.25 });
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.0, 10), alu);
        const top = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.12), alu);
        top.position.y = 0.5; grp.add(leg, top);
        grp.position.set(0.55, 0.9, 0); grp.rotation.z = -0.15;
        g.add(grp);
        break;
      }
      case 'husk': { // mini rocket on back
        const grp = new THREE.Group();
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.7, 10),
          new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.6, roughness: 0.3 }));
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 10),
          new THREE.MeshStandardMaterial({ color: 0xe33229 }));
        nose.position.y = 0.5; grp.add(body, nose);
        grp.scale.setScalar(1.4);
        grp.position.set(-0.2, 1.7, -0.45); grp.rotation.z = 0.12;
        g.add(grp);
        break;
      }
      case 'zuck': { // VR headset strapped to head sprite area
        const visor = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.25, 0.3),
          new THREE.MeshStandardMaterial({ color: 0x111118, roughness: 0.3 }));
        visor.position.set(0, 2.05, 0.15);
        g.add(visor);
        break;
      }
    }
  }

  findBone(part: string): THREE.Object3D | null {
    let found: THREE.Object3D | null = null;
    this.group.traverse((o) => { if (!found && (o as THREE.Bone).isBone && o.name.includes(part)) found = o; });
    return found;
  }

  play(name: string, fade = 0.15, timeScale = 1, once = false) {
    const a = this.actions.get(name) ?? this.actions.get('Idle');
    if (!a) return;
    if (this.current === a && !once) { a.timeScale = timeScale; return; }
    a.reset();
    a.timeScale = timeScale;
    if (once) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
    else a.setLoop(THREE.LoopRepeat, Infinity);
    if (this.current && this.current !== a) this.current.crossFadeTo(a, fade, false);
    a.play();
    this.current = a;
  }

  flash(color: number, intensity = 1.6) {
    this.flashCol.setHex(color);
    for (const m of this.mats) { m.emissive.copy(this.flashCol); m.emissiveIntensity = intensity; }
  }

  update(f: Fighter, dt: number, camera: THREE.Camera) {
    this.t += dt;
    this.mixer?.update(dt);
    // expression variant
    this.applyFace(f.state === 'hit' || f.state === 'down' || f.state === 'ko' ? 'hit' : f.state === 'win' ? 'win' : 'base');
    // position
    this.group.position.set(worldX(f.x), Math.max(0, worldY(f.y)), 0);
    this.group.rotation.y = f.facing === 1 ? Math.PI / 2 : -Math.PI / 2;
    // anim state
    const st = f.state;
    let lean = 0;
    if (st === 'walk') this.play('Walking', 0.15, 1.2);
    else if (st === 'jump' || !f.onGround && st !== 'down' && st !== 'ko') this.play('Jump', 0.12, 1);
    else if (st === 'attack') {
      const dur = f.moveDef ? (f.moveDef.startup + f.moveDef.active + f.moveDef.recovery) / 60 : 0.6;
      this.play('Punch', 0.08, 1.2 / Math.max(0.3, dur));
      const kind = f.moveKind;
      lean = kind === 'kick' || kind === 'sweep' ? -0.5 : kind === 'upper' ? -0.3 : 0.12;
    }
    else if (st === 'hit' || st === 'grabbed') { this.play('No', 0.1, 1.4); lean = -0.45; }
    else if (st === 'block' || st === 'blockstun') { this.play('Idle', 0.1, 0.6); lean = -0.18; }
    else if (st === 'down' || st === 'ko') this.play('Death', 0.15, st === 'ko' ? 0.8 : 1.4, true);
    else if (st === 'win') this.play('Dance', 0.2, 1);
    else if (st === 'intro') this.play('Wave', 0.2, 1);
    else if (st === 'cinematic') this.play('Punch', 0.1, 0.7);
    else this.play('Idle', 0.2, 1);

    this.group.rotation.z = THREE.MathUtils.lerp(this.group.rotation.z, lean, 0.25);
    // bow during Jensen's GPU super (target bows to the GPU)
    const bowT = (f as any).cineBow ? 0.95 : 0;
    this.group.rotation.x = THREE.MathUtils.lerp(this.group.rotation.x, bowT, 0.08);
    // claw pinch anim on attacks
    const pinch = (st === 'attack' && (f.moveKind === 'punch' || f.moveKind === 'grab' || f.moveKind === 'special'))
      ? Math.sin((f.movePhase ?? 0) * Math.PI) * 0.55 : 0;
    for (const c of this.claws) {
      c.userData.top.rotation.z = pinch * 0.5;
      c.userData.bot.rotation.z = -pinch * 0.5;
    }
    // emissive decay
    for (const m of this.mats) m.emissiveIntensity *= 0.86;
    // head sprite position + wobble spring
    const hp = new THREE.Vector3();
    if (this.headBone) this.headBone.getWorldPosition(hp);
    else hp.set(this.group.position.x, this.group.position.y + 1.8, this.group.position.z);
    this.group.worldToLocal(hp);
    // wobble spring — head sits ON the neck, not over the torso
    const target = f.state === 'hit' || f.state === 'down' ? 1.2 : 1.0;
    this.wobV += (target - this.head.scale.x) * 12 * dt;
    this.wobV *= 0.9;
    const s = this.head.scale.x + this.wobV;
    this.head.scale.set(s, s, 1);
    this.head.position.set(hp.x + Math.sin(this.t * 2.5) * 0.03, hp.y + 0.5 + Math.sin(this.t * 3) * 0.04, hp.z + 0.12);
    // billboard toward camera
    const gq = new THREE.Quaternion();
    this.group.getWorldQuaternion(gq);
    this.head.quaternion.copy(gq.invert().multiply(camera.quaternion));
    // orb bob
    const orb = this.group.getObjectByName('orb');
    if (orb) orb.position.y = 1.85 + Math.sin(this.t * 2.2) * 0.12;
  }
}

// ---------- LED backdrop canvas ----------
class LedScreen {
  canvas = document.createElement('canvas');
  tex: THREE.CanvasTexture;
  mesh: THREE.Mesh;
  title: string;
  x = 0;
  constructor(title: string, accent: string) {
    this.title = title;
    this.canvas.width = 1024; this.canvas.height = 256;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: this.tex });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(14, 3.5), mat);
    void accent;
  }
  draw(t: number, lines: string[]) {
    const g = this.canvas.getContext('2d')!;
    g.fillStyle = '#05060a'; g.fillRect(0, 0, 1024, 256);
    g.font = '90px Bangers, Impact'; g.textAlign = 'center';
    const grad = g.createLinearGradient(0, 40, 0, 120);
    grad.addColorStop(0, '#ffe14d'); grad.addColorStop(1, '#ff7a3d');
    g.fillStyle = grad;
    g.fillText(this.title, 512, 115);
    g.font = '40px Bebas Neue, Impact'; g.fillStyle = '#9fd0ff';
    const txt = lines.slice(-6).join('   •   ');
    const w = g.measureText(txt).width || 1;
    this.x = -((t * 90) % (w + 1200));
    g.textAlign = 'left';
    g.fillText(txt, this.x, 200);
    g.fillText(txt, this.x + w + 1200, 200);
    // LED pixel grid
    g.fillStyle = 'rgba(0,0,0,.35)';
    for (let y = 0; y < 256; y += 4) g.fillRect(0, y, 1024, 1);
    this.tex.needsUpdate = true;
  }
}

// ---------- main renderer ----------
export class Render3D {
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer;
  gameCanvas: HTMLCanvasElement;
  rigs = new Map<Fighter, Rig>();
  clock = new THREE.Clock();
  lastUsed = performance.now();
  ready = false;
  led: LedScreen | null = null;
  crowd: { mesh: THREE.InstancedMesh; seeds: number[] } | null = null;
  dust: THREE.Points | null = null;
  jets: THREE.Object3D[] = [];
  stageId = '';
  baseFov = 50;
  camZ = 8.5;

  constructor(gameCanvas: HTMLCanvasElement) {
    this.gameCanvas = gameCanvas;
    this.canvas = document.createElement('canvas');
    this.canvas.style.position = 'fixed';
    this.canvas.style.zIndex = '1';
    this.canvas.style.pointerEvents = 'none';
    document.body.appendChild(this.canvas);
    // #app is position:fixed → forms a stacking context; give IT the z-index
    // so the HUD canvas (its child) composites above the GL canvas.
    const app = gameCanvas.parentElement;
    if (app) app.style.zIndex = '2';
    gameCanvas.style.position = 'relative';

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.camera = new THREE.PerspectiveCamera(this.baseFov, W / H, 0.1, 60);
    this.camera.position.set(0, 1.7, this.camZ);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.35, 0.4, 0.85);
    this.composer.addPass(bloom);
    this.composer.addPass(new OutputPass());

    // environment lighting
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    loadRobot().then(() => { this.ready = true; });

    // hide when not used by a fight
    setInterval(() => {
      if (performance.now() - this.lastUsed > 300) this.canvas.style.display = 'none';
    }, 250);
    addEventListener('resize', () => this.fit());
    this.fit();
  }

  fit() {
    const r = this.gameCanvas.getBoundingClientRect();
    this.canvas.style.left = `${r.left}px`; this.canvas.style.top = `${r.top}px`;
    this.canvas.style.width = `${r.width}px`; this.canvas.style.height = `${r.height}px`;
    this.renderer.setSize(r.width, r.height, false);
    this.composer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.composer.setSize(r.width, r.height);
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
  }

  buildArena(stageId: string, c1: FighterCfg, _c2: FighterCfg) {
    // clear previous arena objects (keep scene/env/camera)
    const keep = new Set<THREE.Object3D>();
    for (const rig of this.rigs.values()) keep.add(rig.group);
    const toRemove = this.scene.children.filter(o => !keep.has(o));
    for (const o of toRemove) this.scene.remove(o);
    this.stageId = stageId;
    this.jets = [];

    void stageId;
    // ===== ONE compact cyberpunk arena (same look for every stage) =====
    const NAVY = 0x05070f, MAGENTA = 0xff2bd6, CYAN = 0x20e8ff, GPU = 0x76b900;

    // ---- fog / bg ----
    this.scene.fog = new THREE.Fog(NAVY, 14, 30);
    this.scene.background = new THREE.Color(NAVY);

    // ---- wet floor strip (dark, no blowout) ----
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x03050a, roughness: 0.25, metalness: 0.5, envMapIntensity: 1.0,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 10), floorMat);
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    this.scene.add(floor);
    // neon edge strips
    const strip = (x: number, z: number, w: number, col: number, intensity = 2.2, thick = 0.05) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, thick),
        new THREE.MeshStandardMaterial({ color: 0x000000, emissive: col, emissiveIntensity: intensity }));
      m.position.set(x, 0.02, z); this.scene.add(m);
    };
    strip(0, -3.4, 22, MAGENTA, 2.6);       // back edge neon
    strip(0, 2.4, 22, CYAN, 0.9, 0.03);     // thin dim front edge
    // fighter ring glow — subtle
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.0, 3.05, 64),
      new THREE.MeshBasicMaterial({ color: MAGENTA, transparent: true, opacity: 0.28 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
    this.scene.add(ring);

    // ---- lights ----
    const key = new THREE.DirectionalLight(0xcfe8ff, 2.4);
    key.position.set(2, 8, 5); key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -8; key.shadow.camera.right = 8;
    this.scene.add(key);
    const rim1 = new THREE.PointLight(MAGENTA, 50, 14); rim1.position.set(-3, 2.2, -1.6); this.scene.add(rim1);
    const rim2 = new THREE.PointLight(CYAN, 50, 14); rim2.position.set(3, 2.2, -1.6); this.scene.add(rim2);
    rim1.name = 'rim1'; rim2.name = 'rim2';
    this.scene.add(new THREE.AmbientLight(0x223344, 0.7));

    // ---- back wall: dark panels + neon tubes + giant holo billboard ----
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x0a0d18, roughness: 0.55, metalness: 0.5 });
    for (let i = 0; i < 12; i++) {
      const w = 1.1 + ((i * 29) % 7) * 0.35, h = 3.5 + ((i * 41) % 9) * 0.9;
      const bld = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.6), wallMat);
      bld.position.set(-10.5 + i * 1.9, h / 2, -6.5 - (i % 3) * 0.9);
      this.scene.add(bld);
    }
    // LED billboard — kept below HUD height
    this.led = new LedScreen('GTC LIVE', c1.accent);
    this.led.mesh.scale.setScalar(0.6);
    this.led.mesh.position.set(0, 3.55, -5.6);
    this.scene.add(this.led.mesh);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(8.9, 2.6, 0.15),
      new THREE.MeshStandardMaterial({ color: 0x05060a, roughness: 0.4, metalness: 0.7 }));
    frame.position.set(0, 3.55, -5.75); this.scene.add(frame);
    // GPU-green holo side billboards
    for (const bx of [-6.5, 6.5]) {
      const holo = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.4),
        new THREE.MeshBasicMaterial({ color: GPU, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      holo.position.set(bx, 3.4, -5.4);
      holo.rotation.z = bx < 0 ? 0.12 : -0.12;
      this.scene.add(holo);
    }
    // vertical neon tubes flanking the fight space
    for (const [x, col] of [[-5.2, MAGENTA], [5.2, CYAN]] as const) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 5.5, 8),
        new THREE.MeshStandardMaterial({ color: 0x000000, emissive: col, emissiveIntensity: 4 }));
      tube.position.set(x, 2.75, -4.2); this.scene.add(tube);
      const pl = new THREE.PointLight(col, 14, 8); pl.position.set(x, 2.5, -3.5); this.scene.add(pl);
    }

    // ---- thin silhouette crowd row behind neon railing ----
    const rail = new THREE.Mesh(new THREE.BoxGeometry(22, 0.06, 0.06),
      new THREE.MeshStandardMaterial({ color: 0, emissive: CYAN, emissiveIntensity: 1.6 }));
    rail.position.set(0, 1.15, -4.6); this.scene.add(rail);
    const n = 40;
    const geo = new THREE.CapsuleGeometry(0.15, 0.55, 3, 6);
    const mat = new THREE.MeshStandardMaterial({ color: 0x05060c, roughness: 0.95 });
    const im = new THREE.InstancedMesh(geo, mat, n);
    const seeds: number[] = [];
    const dummy = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const x = -10 + (i / n) * 20 + (Math.random() - 0.5) * 0.4;
      seeds.push(Math.random() * 10);
      dummy.position.set(x, 0.5, -4.9);
      dummy.scale.setScalar(0.85 + Math.random() * 0.4);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    this.scene.add(im);
    this.crowd = { mesh: im, seeds };

    // ---- light rain ----
    const pn = 350;
    const pg = new THREE.BufferGeometry();
    const pos = new Float32Array(pn * 3);
    for (let i = 0; i < pn; i++) { pos[i * 3] = (Math.random() - 0.5) * 18; pos[i * 3 + 1] = Math.random() * 7; pos[i * 3 + 2] = -1 - Math.random() * 6; }
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0x9fd0ff, size: 0.03, transparent: true, opacity: 0.5 }));
    this.scene.add(this.dust);

    // ---- subtle spot cones ----
    const coneMat = (c: number) => new THREE.MeshBasicMaterial({
      color: c, transparent: true, opacity: 0.03, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    for (const [x, col] of [[-3.6, MAGENTA], [3.6, CYAN]] as const) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.8, 7, 24, 1, true), coneMat(col));
      cone.position.set(x, 3.8, -1);
      this.scene.add(cone);
    }
  }

  release() {
    for (const rig of this.rigs.values()) this.scene.remove(rig.group);
    this.rigs.clear();
    this.canvas.style.display = 'none';
  }

  ensureRig(f: Fighter): Rig {
    let r = this.rigs.get(f);
    if (!r) {
      r = new Rig(f.cfg);
      this.rigs.set(f, r);
      this.scene.add(r.group);
    }
    // upgrade capsule → robot once loaded
    if (this.ready && !r.mixer && robotProto) {
      this.scene.remove(r.group);
      this.rigs.delete(f);
      r = new Rig(f.cfg);
      this.rigs.set(f, r);
      this.scene.add(r.group);
    }
    return r;
  }

  update(fight: Fight) {
    this.lastUsed = performance.now();
    this.canvas.style.display = 'block';
    const dt = Math.min(0.1, this.clock.getDelta());
    const t = this.clock.elapsedTime;

    // prune rigs from a previous fight
    for (const [f, rig] of [...this.rigs]) {
      if (f !== fight.f1 && f !== fight.f2) { this.scene.remove(rig.group); this.rigs.delete(f); }
    }
    if (this.stageId !== fight.stage.id || this.rigs.size === 0)
      this.buildArena(fight.stage.id, fight.f1.cfg, fight.f2.cfg);

    // rigs
    for (const f of [fight.f1, fight.f2]) {
      const rig = this.ensureRig(f);
      rig.update(f, dt, this.camera);
      if (f.hitFlash === 8) rig.flash(0xff2222, 2.2);
      if (f.state === 'blockstun' && f.stateT === (f.moveDef?.blockstun ?? 0)) rig.flash(0x4488ff, 1.2);
      if (f.bombReady) { // scandal ready aura pulse
        for (const m of rig.mats) { m.emissive.setHex(0xffe14d); m.emissiveIntensity = 0.25 + Math.sin(t * 8) * 0.2; }
      }
    }

    // LED
    this.led?.draw(t, fight.tickerText.length ? fight.tickerText : [fight.stage.name]);

    // crowd bob
    if (this.crowd) {
      const { mesh, seeds } = this.crowd;
      const dummy = new THREE.Object3D();
      const hype = Math.min(1, (fight.hype[0] + fight.hype[1]) / 80 + 0.3);
      const gpuBow = fight.cine?.kind === 'super' && fight.cine.owner.cfg.id === 'jensen'
        && fight.cine.t > 60 && fight.cine.t < 165;
      for (let i = 0; i < seeds.length; i++) {
        mesh.getMatrixAt(i, dummy.matrix);
        dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
        dummy.position.y = 0.5 + Math.abs(Math.sin(t * (2 + hype * 4) + seeds[i])) * 0.22 * hype;
        dummy.rotation.z = gpuBow ? (dummy.position.x < 0 ? -0.5 : 0.5) : 0;
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    // rain fall
    if (this.dust) {
      const a = this.dust.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < a.count; i++) {
        let y = a.getY(i) - dt * 6.5;
        if (y < 0) y = 7;
        a.setY(i, y);
      }
      a.needsUpdate = true;
    }
    for (const j of this.jets) { j.position.x += dt * 3; if (j.position.x > 13) j.position.x = -13; }

    // rim lights track fighters for edge separation
    const r1 = this.scene.getObjectByName('rim1') as THREE.PointLight | undefined;
    const r2 = this.scene.getObjectByName('rim2') as THREE.PointLight | undefined;
    if (r1) r1.position.x += (worldX(fight.f1.x) - 0.8 - r1.position.x) * 0.2;
    if (r2) r2.position.x += (worldX(fight.f2.x) + 0.8 - r2.position.x) * 0.2;

    // camera: track midpoint, zoom by separation, shake, KO push, super punch
    const mid = (fight.f1.x + fight.f2.x) / 2;
    const sep = Math.abs(fight.f1.x - fight.f2.x);
    const mx = worldX(mid);
    // distance computed from fighter total height (body ~2.1 + head ~1.2 top ≈ 2.9)
    // → full figure ≈ 55% of screen height; also fit horizontal separation
    const halfFov = Math.tan(THREE.MathUtils.degToRad(this.baseFov) / 2);
    const needH = (2.9 / 0.55) / (2 * halfFov);
    const needW = (sep / 100 / 2 + 1.5) / (halfFov * this.camera.aspect);
    const targetZ = THREE.MathUtils.clamp(Math.max(needH, needW), 4.8, 8.5);
    this.camZ += (targetZ - this.camZ) * 0.06;
    const shx = (Math.random() - 0.5) * fight.shake * 0.012;
    const shy = (Math.random() - 0.5) * fight.shake * 0.012;
    let fovT = this.baseFov;
    let zMul = 1;
    if (fight.cine) { fovT = 42; zMul = 0.9; }
    if (fight.koStamp > 0) { fovT = 40; zMul = 0.75; }
    this.camera.fov += (fovT - this.camera.fov) * 0.08;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(mx + shx, 1.5 + shy, this.camZ * zMul);
    this.camera.lookAt(mx, 1.15, 0);

    this.composer.render();
  }
}
