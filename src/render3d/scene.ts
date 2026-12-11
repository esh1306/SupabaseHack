// Three.js 3D renderer for the fight scene. Owns its own WebGL canvas placed
// behind the 2D HUD canvas. Sim stays in fight.ts — this is pure presentation.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { FighterCfg } from '../data';
import type { Fight, Fighter } from '../fight';

const W = 1280, H = 720;
const worldX = (x: number) => (x - 640) / 100;
const worldY = (y: number) => (600 - y) / 100; // FLOOR_Y=600

function hex(c: string) { return new THREE.Color(c); }

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('/draco/');
const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

interface GlbProto { scene: THREE.Group; clips: THREE.AnimationClip[]; height: number }
const glbProtos = new Map<string, GlbProto>();
const glbPromises = new Map<string, Promise<GlbProto | null>>();

function loadGlbModel(path: string): Promise<GlbProto | null> {
  const existing = glbPromises.get(path);
  if (existing) return existing;
  const p = new Promise<GlbProto | null>((resolve) => {
    gltfLoader.load(
      path,
      (g) => {
        const box = new THREE.Box3().setFromObject(g.scene);
        const h = Math.max(1.2, box.max.y - box.min.y);
        const proto = { scene: g.scene, clips: g.animations, height: h };
        glbProtos.set(path, proto);
        resolve(proto);
      },
      undefined,
      () => resolve(null)
    );
  });
  glbPromises.set(path, p);
  return p;
}

// Preload all humanoid GLBs immediately
for (const m of ['models/trump.glb', 'models/modi.glb', 'models/rahul.glb', 'models/vijay.glb']) {
  loadGlbModel(m);
}

// ---------- per-fighter rig ----------
class Rig {
  group = new THREE.Group();
  mixer: THREE.AnimationMixer | null = null;
  actions = new Map<string, THREE.AnimationAction>();
  current: THREE.AnimationAction | null = null;
  currentName = '';
  headBone: THREE.Object3D | null = null;
  handL: THREE.Object3D | null = null;
  handR: THREE.Object3D | null = null;
  mats: THREE.MeshStandardMaterial[] = [];
  flashCol = new THREE.Color(0, 0, 0);
  cfg: FighterCfg;
  t = 0;
  loadedGlb = false;

  constructor(cfg: FighterCfg) {
    this.cfg = cfg;
    this.group.rotation.order = 'YXZ';
    this.buildBody();
  }

  buildBody() {
    const proto = glbProtos.get(this.cfg.glb);
    if (proto) {
      this.buildHumanoid(proto);
      this.loadedGlb = true;
    } else {
      this.buildCapsule();
      loadGlbModel(this.cfg.glb);
    }
  }

  buildHumanoid(proto: GlbProto) {
    const model = skeletonClone(proto.scene) as THREE.Group;
    const targetH = 2.25;
    const s = targetH / proto.height;
    model.scale.setScalar(s);

    const outfit = hex(this.cfg.outfit);
    const skin = hex(this.cfg.skin);

    model.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const bn = o.name;
        if (/^Head(_|$)/i.test(bn)) this.headBone = o;
        if (/LeftHand(_|$)/i.test(bn)) this.handL = o;
        if (/RightHand(_|$)/i.test(bn)) this.handR = o;
      }
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        const mn = (m.name || '').toLowerCase();
        const src = Array.isArray(m.material) ? m.material[0] : m.material;
        const mat = (src as THREE.MeshStandardMaterial).clone();
        const matName = (mat.name || '').toLowerCase();

        // Customize per character while keeping Trump's custom baked textures intact
        if (this.cfg.id !== 'trump') {
          if (matName.includes('outfit_top') || mn.includes('outfittop') || mn.includes('kurta')) {
            mat.map = null;
            mat.color.copy(outfit);
            mat.roughness = this.cfg.look.leather ? 0.15 : 0.55;
            mat.metalness = this.cfg.look.leather ? 0.65 : 0.15;
            mat.envMapIntensity = this.cfg.look.leather ? 2.2 : 1.1;
          } else if (matName.includes('outfit_bottom') || mn.includes('outfitbottom')) {
            mat.map = null;
            mat.color.setHex(this.cfg.id === 'jensen' ? 0x16181d : 0x1c355e); // dark jeans
            mat.roughness = 0.65;
            mat.metalness = 0.1;
          } else if (matName.includes('outfit_shoes') || mn.includes('shoes')) {
            mat.map = null;
            mat.color.setHex(0x18181b);
            mat.roughness = 0.4;
          } else if (matName.includes('avatarbody') || matName.includes('avatarhead')) {
            mat.color.lerp(skin, 0.35);
          }
        }
        this.mats.push(mat);
        m.material = mat;
      }
    });

    this.mixer = new THREE.AnimationMixer(model);
    for (const c of proto.clips) {
      this.actions.set(c.name, this.mixer.clipAction(c));
    }
    this.play('stance', 0);
    this.group.add(model);
    this.buildProps();
  }

  buildProps() {
    // Attach signature 3D weapons directly to the humanoid hand bones!
    if (this.cfg.id === 'jensen') {
      // Right hand: metallic kitchen spatula; Left hand: glowing RTX GPU card
      if (this.handR) {
        const spat = new THREE.Group();
        const handle = new THREE.Mesh(
          new THREE.CylinderGeometry(0.025, 0.03, 0.35, 8),
          new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.4 })
        );
        handle.position.y = 0.18;
        const neck = new THREE.Mesh(
          new THREE.CylinderGeometry(0.015, 0.02, 0.25, 8),
          new THREE.MeshStandardMaterial({ color: 0xd0d5dd, metalness: 0.9, roughness: 0.2 })
        );
        neck.position.y = 0.42;
        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(0.22, 0.28, 0.015),
          new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.92, roughness: 0.18 })
        );
        blade.position.y = 0.64;
        spat.add(handle, neck, blade);
        spat.rotation.x = Math.PI / 2;
        this.handR.add(spat);
      }
      if (this.handL) {
        const gpu = new THREE.Group();
        const pcb = new THREE.Mesh(
          new THREE.BoxGeometry(0.38, 0.22, 0.05),
          new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.7, roughness: 0.25 })
        );
        const glow = new THREE.Mesh(
          new THREE.BoxGeometry(0.4, 0.24, 0.02),
          new THREE.MeshStandardMaterial({ color: 0x76b900, emissive: 0x76b900, emissiveIntensity: 2.2 })
        );
        glow.position.z = 0.025;
        gpu.add(pcb, glow);
        gpu.position.set(0, 0.12, 0);
        this.handL.add(gpu);
      }
    } else if (this.cfg.id === 'husk') {
      // White porcelain bathroom sink with faucet attached to right hand
      if (this.handR) {
        const sink = new THREE.Group();
        const porcelain = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.15, metalness: 0.1 });
        const basin = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.34), porcelain);
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.18, 10), porcelain);
        pipe.position.y = -0.18;
        const faucet = new THREE.Mesh(
          new THREE.CylinderGeometry(0.025, 0.025, 0.18, 8),
          new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.9, roughness: 0.2 })
        );
        faucet.position.set(0, 0.18, -0.1);
        sink.add(basin, pipe, faucet);
        sink.position.set(0, 0.18, 0.08);
        this.handR.add(sink);
      }
    } else if (this.cfg.id === 'altmode') {
      // Glowing Worldcoin Iris Orb in right hand
      if (this.handR) {
        const orb = new THREE.Group();
        const chrome = new THREE.Mesh(
          new THREE.SphereGeometry(0.18, 20, 20),
          new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.1, emissive: 0x10a9a0, emissiveIntensity: 0.6 })
        );
        const iris = new THREE.Mesh(
          new THREE.SphereGeometry(0.09, 14, 14),
          new THREE.MeshStandardMaterial({ color: 0x00f0ff, emissive: 0x00f0ff, emissiveIntensity: 2.5 })
        );
        iris.position.z = 0.12;
        orb.add(chrome, iris);
        orb.position.set(0, 0.2, 0.06);
        this.handR.add(orb);
      }
    } else if (this.cfg.id === 'trump') {
      // Golden Tariff Stamp / Folder in right hand
      if (this.handR) {
        const order = new THREE.Mesh(
          new THREE.BoxGeometry(0.28, 0.36, 0.03),
          new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.8, roughness: 0.2, emissive: 0x78350f, emissiveIntensity: 0.4 })
        );
        order.position.set(0, 0.18, 0.04);
        this.handR.add(order);
      }
    }
  }

  buildCapsule() {
    const mat = new THREE.MeshStandardMaterial({ color: hex(this.cfg.outfit), roughness: 0.4, metalness: 0.3 });
    this.mats.push(mat);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 1.1, 6, 12), mat);
    body.position.y = 1.0; body.castShadow = true;
    this.group.add(body);
  }

  play(name: string, fade = 0.12, timeScale = 1, once = false) {
    const a = this.actions.get(name) ?? this.actions.get('stance');
    if (!a) return;
    if (this.currentName === name && !once) {
      a.timeScale = timeScale;
      return;
    }
    this.currentName = name;
    a.reset();
    a.timeScale = timeScale;
    if (once) {
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
    } else {
      a.setLoop(THREE.LoopRepeat, Infinity);
    }
    if (this.current && this.current !== a) {
      this.current.crossFadeTo(a, fade, false);
    }
    a.play();
    this.current = a;
  }

  flash(color: number, intensity = 1.6) {
    this.flashCol.setHex(color);
    for (const m of this.mats) { m.emissive.copy(this.flashCol); m.emissiveIntensity = intensity; }
  }

  update(f: Fighter, dt: number, _camera: THREE.Camera) {
    this.t += dt;
    this.mixer?.update(dt);

    // Position & facing (GLB models face +Z; rotate Y to face right (+X) or left (-X))
    this.group.position.set(worldX(f.x), Math.max(0, worldY(f.y)), 0);
    this.group.rotation.y = f.facing === 1 ? Math.PI / 2 : -Math.PI / 2;

    // Map fighter state & moves to the 21 real Mixamo fighting animations in the GLB!
    const st = f.state;
    if (st === 'attack' && f.move) {
      const dur = f.moveDef ? (f.moveDef.startup + f.moveDef.active + f.moveDef.recovery) / 60 : 0.45;
      const moveClipMap: Record<string, string> = {
        jab: 'cross_m',
        cross: 'hook',
        kick: 'kick_m',
        uppercut: 'uppercut',
        roundhouse: 'spinback',
        finisher: 'dropkick',
        lowJab: 'lowjab_m',
        sweep: 'sweep',
        special1: 'palm',
        special2: 'dropkick',
        airPunch: 'cross',
        airKick: 'kick_m',
        grab: 'headbutt',
      };
      const clipName = moveClipMap[f.move] || 'cross_m';
      this.play(clipName, 0.06, Math.min(2.0, Math.max(1.0, 0.65 / Math.max(0.25, dur))), true);
    } else if (st === 'hit' || st === 'grabbed') {
      this.play('hit', 0.06, 1.3, true);
    } else if (st === 'block' || st === 'blockstun' || (f.blocking && f.onGround && st !== 'jump')) {
      this.play('block', 0.08, 1.0);
    } else if (st === 'down' || st === 'ko') {
      if (st === 'down' && f.stateT < 18) {
        this.play('getup', 0.1, 1.3, true);
      } else {
        this.play('knockdown', 0.1, 1.1, true);
      }
    } else if (st === 'win') {
      this.play('dance', 0.18, 1.0);
    } else if (st === 'jump' || !f.onGround) {
      this.play('jump', 0.1, 1.0, true);
    } else if (st === 'crouch' || f.crouch) {
      this.play('crouch', 0.08, 1.0);
    } else if (st === 'walk') {
      const movingForward = f.vx * f.facing >= 0;
      this.play(movingForward ? 'walk_fwd' : 'walk_back', 0.1, 1.25);
    } else if (st === 'cinematic') {
      if ((f as any).cineBow) {
        this.play('crouch', 0.15, 0.5);
      } else {
        this.play('palm', 0.12, 0.8);
      }
    } else {
      this.play('stance', 0.15, 1.0);
    }

    // Bow during Jensen's GPU super
    const bowT = (f as any).cineBow ? 0.65 : 0;
    this.group.rotation.x = THREE.MathUtils.lerp(this.group.rotation.x, bowT, 0.1);

    // Emissive decay
    for (const m of this.mats) m.emissiveIntensity *= 0.86;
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

    this.ready = true;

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
    // upgrade capsule → humanoid GLB once loaded
    if (!r.loadedGlb && glbProtos.has(f.cfg.glb)) {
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
