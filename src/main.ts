import './style.css';
import { Fight, DIFFS, emptyPad, type Pad, type Diff } from './fight';
import { FIGHTERS, STAGES, TICKER_LINES, type FighterCfg, type StageCfg } from './data';
import { Menu, type FightReq, type GameMode } from './ui';
import { Arena, subscribeFights, supabase } from './supabase';
import { mountCrowd } from './crowd';
import { sfx } from './sfx';
import QRCode from 'qrcode';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const W = 1280, H = 720;

// ---------- crowd route ----------
const params = new URLSearchParams(location.search);
const crowdCode = params.get('crowd');
if (crowdCode) {
  mountCrowd(crowdCode.toUpperCase());
} else {
  queueMicrotask(boot); // defer until module-level state (ticker, input) is initialised
}

function fit() {
  const s = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = `${W * s}px`; canvas.style.height = `${H * s}px`;
}
addEventListener('resize', fit); fit();

// ---------- shared ticker ----------
const ticker = { lines: [...TICKER_LINES], x: W, push(s: string) { this.lines.push(s); if (this.lines.length > 24) this.lines.splice(0, this.lines.length - 24); } };
subscribeFights((row) => ticker.push(`LIVE: ${row.loser} just got destroyed by ${row.finisher} in arena ${row.arena}`));

// ---------- input ----------
const keys = new Set<string>();
const pressed = new Set<string>();
addEventListener('keydown', (e) => {
  if (!keys.has(e.code)) pressed.add(e.code);
  keys.add(e.code);
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
  sfx.unlock();
  if (scene === 'menu' && menu && !e.repeat && menu.key(e.code)) { e.preventDefault(); pressed.delete(e.code); }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('pointerdown', () => sfx.unlock(), { once: false });

function padFromKeys(p1: boolean): Pad {
  const p = emptyPad();
  if (p1) {
    p.left = keys.has('KeyA'); p.right = keys.has('KeyD'); p.up = keys.has('KeyW'); p.down = keys.has('KeyS');
    p.punch = pressed.has('KeyJ'); p.kick = pressed.has('KeyK'); p.grab = pressed.has('KeyI');
    p.super = pressed.has('KeyL'); p.bomb = pressed.has('KeyU');
  } else {
    p.left = keys.has('ArrowLeft'); p.right = keys.has('ArrowRight'); p.up = keys.has('ArrowUp'); p.down = keys.has('ArrowDown');
    p.punch = pressed.has('Numpad1') || pressed.has('Comma');
    p.kick = pressed.has('Numpad2') || pressed.has('Period');
    p.grab = pressed.has('Numpad3') || pressed.has('Slash');
    p.super = pressed.has('Numpad4') || pressed.has('Semicolon');
    p.bomb = pressed.has('Numpad5') || pressed.has('Quote');
  }
  return p;
}

// ---------- touch controls ----------
const touchHeld = new Set<string>(); const touchPressed = new Set<string>();
function setupTouch() {
  if (!matchMedia('(pointer:coarse)').matches) return;
  const el = document.getElementById('touch')!;
  el.classList.add('on');
  const defs: [string, string, string, string][] = [
    // label, code, left, bottom
    ['◀', 'KeyA', '3%', '4%'], ['▶', 'KeyD', '14%', '4%'], ['▲', 'KeyW', '8.5%', '18%'], ['▼', 'KeyS', '8.5%', '4%'],
    ['P', 'KeyJ', '78%', '4%'], ['K', 'KeyK', '89%', '4%'], ['G', 'KeyI', '72%', '18%'], ['S', 'KeyL', '83%', '18%'], ['💣', 'KeyU', '94%', '18%'],
  ];
  for (const [label, code, l, b] of defs) {
    const d = document.createElement('div');
    d.className = 'tbtn'; d.textContent = label;
    d.style.left = l; d.style.bottom = b;
    d.addEventListener('pointerdown', (e) => { e.preventDefault(); touchHeld.add(code); touchPressed.add(code); sfx.unlock(); });
    d.addEventListener('pointerup', () => touchHeld.delete(code));
    d.addEventListener('pointercancel', () => touchHeld.delete(code));
    d.addEventListener('pointerleave', () => touchHeld.delete(code));
    el.appendChild(d);
  }
}
setupTouch();

function padTouch(): Pad {
  const p = emptyPad();
  p.left = touchHeld.has('KeyA'); p.right = touchHeld.has('KeyD'); p.up = touchHeld.has('KeyW'); p.down = touchHeld.has('KeyS');
  p.punch = touchPressed.has('KeyJ'); p.kick = touchPressed.has('KeyK'); p.grab = touchPressed.has('KeyI');
  p.super = touchPressed.has('KeyL'); p.bomb = touchPressed.has('KeyU');
  return p;
}

// ---------- game state ----------
type Scene = 'menu' | 'fight';
let scene: Scene = 'menu';
let menu: Menu | null = null;
let fight: Fight | null = null;
let gameMode: GameMode = 'ai';
let endT = 0;
let arena: Arena | null = null;
let qrCanvas: HTMLCanvasElement | null = null;

async function makeArena() {
  if (!supabase || arena) return;
  arena = new Arena();
  const code = await arena.create().catch(() => null);
  if (code) {
    qrCanvas = document.createElement('canvas');
    try {
      await QRCode.toCanvas(qrCanvas, `${location.origin}/?crowd=${code}`, { width: 96, margin: 1 });
    } catch { qrCanvas = null; }
    ticker.push(`ARENA ${code} OPEN — scan the QR code to join the crowd!`);
    menu?.setArena(code, qrCanvas);
  }
}

function disposeFight() {
  (fight as any)?.dispose?.();
  (fight as any)?.destroy?.();
  fight = null;
}

function newFight(c1: FighterCfg, c2: FighterCfg, st: StageCfg, mode: 'cpu' | 'local', d: Diff) {
  disposeFight();
  const f = new Fight(c1, c2, st, mode, d, arena, { push: (s) => ticker.push(s) }, qrCanvas);
  f.onTicker = (s) => ticker.push(s);
  fight = f;
  endT = 0;
  scene = 'fight';
  menu?.hide();
}

function startFight(r: FightReq) {
  gameMode = r.game;
  sfx.fight();
  newFight(FIGHTERS[r.c1], FIGHTERS[r.c2], STAGES[r.stage], r.mode, DIFFS[['easy', 'normal', 'hard'][r.diff]]);
  if (r.game === 'friend') menu?.showReminder(FIGHTERS[r.c1], FIGHTERS[r.c2]);
}

function backToMenu(show: (m: Menu) => void) {
  disposeFight();
  menu?.hideReminder();
  scene = 'menu';
  ctx.clearRect(0, 0, W, H);
  if (menu) show(menu);
}

function boot() {
  const root = document.getElementById('menu')!;
  menu = new Menu(root, ticker, startFight);
  menu.title();
  makeArena();
  let last = performance.now(), acc = 0;
  const STEP = 1000 / 60;

  function frame(now: number) {
    requestAnimationFrame(frame);
    acc += Math.min(100, now - last); last = now;
    let ticked = false;
    while (acc >= STEP) {
      acc -= STEP;
      tick();
      ticked = true;
    }
    render();
    if (ticked) {
      pressed.clear();
      touchPressed.clear();
    }
  }

  function tick() {
    ticker.x -= 2.4;
    if (scene !== 'fight' || !fight) return;
    const p1 = mergePad(padFromKeys(true), padTouch());
    const p2 = padFromKeys(false);
    fight.update(p1, p2);
    if (fight.phase !== 'matchEnd') return;
    endT++;
    if (endT < 45) return;
    const ok = pressed.has('Enter') || touchPressed.has('KeyJ');
    const back = pressed.has('Backspace') || pressed.has('Escape');
    if (ok) {
      newFight(fight.f1.cfg, fight.f2.cfg, fight.stage, fight.mode, fight.diff);
    } else if (back) {
      const mode = gameMode;
      backToMenu((m) => m.select(mode));
    }
  }

  function render() {
    if (scene === 'fight' && fight) {
      fight.tickerText = ticker.lines;
      fight.draw(ctx);
    } else {
      ctx.clearRect(0, 0, W, H);
    }
  }

  requestAnimationFrame(frame);
}

function mergePad(a: Pad, b: Pad): Pad {
  return {
    left: a.left || b.left, right: a.right || b.right, up: a.up || b.up, down: a.down || b.down,
    punch: a.punch || b.punch, kick: a.kick || b.kick, grab: a.grab || b.grab, super: a.super || b.super, bomb: a.bomb || b.bomb,
  };
}
