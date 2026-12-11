// The fight scene: simulation at 60Hz + rendering + cinematics + crowd FX.
import { MOVES, type FighterCfg, type StageCfg } from './data';
import { drawFighter, type Pose } from './characters';
import { drawStage, FLOOR_Y } from './stages';
import { Render3D } from './render3d/scene';
import { sfx } from './sfx';
import type { Arena } from './supabase';
import { recordFight } from './supabase';

export interface Pad {
  left: boolean; right: boolean; up: boolean; down: boolean;
  punch: boolean; kick: boolean; grab: boolean; super: boolean; bomb: boolean;
}
export const emptyPad = (): Pad => ({ left: false, right: false, up: false, down: false, punch: false, kick: false, grab: false, super: false, bomb: false });

export interface Diff { reaction: number; block: number; punish: number; aggression: number; superChance: number }
export const DIFFS: Record<string, Diff> = {
  easy:   { reaction: 0.42, block: 0.18, punish: 0.2,  aggression: 0.45, superChance: 0.35 },
  normal: { reaction: 0.26, block: 0.45, punish: 0.5,  aggression: 0.65, superChance: 0.7 },
  hard:   { reaction: 0.14, block: 0.75, punish: 0.85, aggression: 0.8,  superChance: 1 },
};

const GRAV = 0.8, W = 1280, H = 720;
const RANGE = 120;

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; grav?: number; shape?: 'rect' | 'circ' | 'emoji'; text?: string }
interface Floater { x: number; y: number; vy: number; life: number; text: string; color: string; size: number }
interface Callout { life: number; text: string; color: string }
interface Tomato { x: number; y: number; vx: number; side: 1 | 2; hit: boolean }

type FState = 'idle' | 'walk' | 'jump' | 'crouch' | 'attack' | 'hit' | 'block' | 'blockstun' | 'down' | 'grabbed' | 'ko' | 'intro' | 'win' | 'cinematic';

export class Fighter {
  cfg: FighterCfg;
  x: number; y = FLOOR_Y; vx = 0; vy = 0;
  facing: 1 | -1;
  hp = 100; meter = 0;
  state: FState = 'idle'; stateT = 0;
  move: string | null = null; movePhase = 0; hasHit = false;
  crouch = false; blocking = false; onGround = true;
  combo = 0; comboT = 0;
  bombUsed = false; bombReady = false; readyFlash = 0;
  rounds = 0;
  hitFlash = 0;
  cineBow = false;
  squashT = 0;
  speech: string | null = null; speechT = 0;
  // AI
  aiPad: Pad = emptyPad();
  aiTimer = 0; aiPlan = 'approach';

  constructor(cfg: FighterCfg, x: number, facing: 1 | -1) {
    this.cfg = cfg; this.x = x; this.facing = facing;
  }
  get attacking() { return this.state === 'attack'; }
  get airborne() { return !this.onGround; }
  get moveDef() { return this.move ? MOVES[this.move] : null; }
  get busy() { return ['attack', 'hit', 'blockstun', 'down', 'grabbed', 'ko', 'cinematic'].includes(this.state); }
  get moveKind(): Pose['moveKind'] {
    if (!this.move) return undefined;
    const m = this.move;
    if (m === 'sweep') return 'sweep';
    if (m === 'uppercut' || m === 'finisher') return 'upper';
    if (m === 'grab') return 'grab';
    if (m === 'special1' || m === 'special2') return 'special';
    if (m.includes('ick') || m === 'roundhouse' || m === 'airKick' || m === 'kick') return 'kick';
    return 'punch';
  }
  resetRound(x: number, facing: 1 | -1) {
    this.x = x; this.y = FLOOR_Y; this.vx = 0; this.vy = 0; this.facing = facing;
    this.hp = 100; this.state = 'idle'; this.stateT = 0; this.move = null;
    this.combo = 0; this.crouch = false; this.blocking = false; this.onGround = true;
  }
}

let r3d: Render3D | null | undefined;
function getR3D(): Render3D | null {
  if (r3d === undefined) {
    try {
      r3d = new Render3D(document.getElementById('game') as HTMLCanvasElement);
    } catch (e) {
      console.warn('3D renderer unavailable, falling back to 2D', e);
      r3d = null;
    }
  }
  return r3d ?? null;
}

interface Cine {
  kind: 'super' | 'scandal';
  owner: Fighter; target: Fighter;
  t: number; dur: number;
  blocked: boolean;
  applied: boolean;
  headl?: string;
}

export class Fight {
  f1: Fighter; f2: Fighter;
  stage: StageCfg;
  mode: 'cpu' | 'local';
  diff: Diff;
  phase: 'intro' | 'fight' | 'roundEnd' | 'matchEnd' = 'intro';
  phaseT = 0;
  round = 1;
  timer = 60 * 60;
  t = 0;
  particles: Particle[] = [];
  floaters: Floater[] = [];
  callouts: Callout[] = [];
  tomatoes: Tomato[] = [];
  emojis: { x: number; y: number; vy: number; life: number; ch: string; side: 1 | 2 }[] = [];
  leaks: { f: Fighter; t: number; by: string; headl: string }[] = [];
  shake = 0; hitstop = 0; slowmo = 0; zoom = 1; zoomTX = 0; zoomTY = 0;
  cine: Cine | null = null;
  koStamp = 0; koSlow = false;
  hype = [0, 0];
  arena: Arena | null = null;
  arenaCode: string | null = null;
  crowdCap = 30;
  stateTimer = 0;
  ticker: { push: (s: string) => void };
  tickerText: string[] = [];
  tickerX = W;
  introBubble = 0;
  onTicker: ((s: string) => void) | null = null;
  qrCanvas: HTMLCanvasElement | null = null;
  matchWinner: Fighter | null = null;
  recorded = false;
  lastHitBy: { f: Fighter | null; move: string; viaBomb: boolean } = { f: null, move: '', viaBomb: false };

  constructor(c1: FighterCfg, c2: FighterCfg, stage: StageCfg, mode: 'cpu' | 'local', diff: Diff, arena: Arena | null, ticker: { push: (s: string) => void }, qr: HTMLCanvasElement | null) {
    this.f1 = new Fighter(c1, 420, 1);
    this.f2 = new Fighter(c2, 860, -1);
    this.stage = stage; this.mode = mode; this.diff = diff;
    this.arena = arena; this.ticker = ticker; this.qrCanvas = qr;
    this.f1.state = 'intro'; this.f2.state = 'intro';
    this.f1.speech = c1.introLine; this.f1.speechT = 200;
    this.f2.speech = c2.introLine; this.f2.speechT = 260;
    this.phaseT = 0;
    this.arenaCode = arena?.code ?? null;
    if (arena) {
      arena.onCrowd = (e) => this.onCrowd(e);
    }
    ticker.push(`LIVE NOW: ${c1.name} vs ${c2.name} — loser pivots to podcasting`);
  }

  pushTicker(s: string) { this.onTicker?.(s); }

  onCrowd(e: { type: string; side: 1 | 2; name?: string }) {
    const f = e.side === 1 ? this.f1 : this.f2;
    const i = e.side - 1;
    this.hype[i] = Math.min(100, this.hype[i] + 6);
    const sx = e.side === 1 ? 60 : W - 60;
    if (e.type === 'cheer') {
      f.meter = Math.min(100, f.meter + 0.5);
      this.emojis.push({ x: sx + Math.random() * 100 - 50, y: FLOOR_Y - 60, vy: -2.2, life: 90, ch: ['📣', '🔥', '💪', '👏'][Math.floor(Math.random() * 4)], side: e.side });
      if (Math.random() < 0.15) sfx.cheer();
    } else if (e.type === 'tomato') {
      this.tomatoes.push({ x: e.side === 1 ? W + 20 : -20, y: 320 + Math.random() * 150, vx: e.side === 1 ? -9 : 9, side: e.side, hit: false });
      this.emojis.push({ x: sx, y: FLOOR_Y - 80, vy: -2, life: 80, ch: '🍅', side: e.side });
    } else if (e.type === 'short') {
      const target = e.side === 1 ? this.f2 : this.f1; // hits the OPPONENT
      this.emojis.push({ x: target.x + (Math.random() * 60 - 30), y: target.y - 220, vy: -1.8, life: 90, ch: '📉', side: e.side });
      if (Math.random() < 0.1) this.pushTicker(`BREAKING: ${e.name ?? 'Anon'} shorts ${target.cfg.name}'s stock mid-fight`);
    } else if (e.type === 'leak' && !this.cine) {
      // mini scandal on the OPPONENT of the side that sent it
      const target = e.side === 1 ? this.f2 : this.f1;
      if (this.phase === 'fight' && target.hp > 0) {
        target.hp = Math.max(0, target.hp - 2);
        target.hitFlash = 6;
      }
      this.leaks.push({ f: target, t: 130, by: e.name ?? 'ANONYMOUS', headl: target.cfg.scandal.headline });
      this.burst(target.x, target.y - 120, 10, '#f2ecd8', 3);
      this.pushTicker(`${e.name ?? 'ANON'} LEAKED DIRT ON ${target.cfg.name}`);
      sfx.stamp();
    }
  }

  // called by the scene manager when leaving the fight.
  dispose() { r3d?.release(); }

  // ---------- UPDATE (60Hz) ----------
  update(p1: Pad, p2: Pad) {
    this.t++;
    // ticker scroll
    this.tickerX -= 2.4;
    if (this.tickerX < -this.tickerText.join('   •   ').length * 11 - 200) this.tickerX = W;

    if (this.hitstop > 0) { this.hitstop--; return; }
    const steps = this.slowmo > 0 ? (this.slowmo--, this.t % 3 === 0 ? 1 : 0) : 1;

    for (let s = 0; s < steps; s++) this.step(p1, p2);

    // fx always tick visually
    this.updateFx();
    if (this.shake > 0) this.shake *= 0.86;
    if (this.koStamp > 0) this.koStamp--;
    // arena state broadcast
    if (this.arena && ++this.stateTimer >= 30) {
      this.stateTimer = 0;
      this.arena.sendState({ p1: this.f1.cfg.id, p2: this.f2.cfg.id, hp1: this.f1.hp, hp2: this.f2.hp });
    }
  }

  step(p1: Pad, p2: Pad) {
    const f1 = this.f1, f2 = this.f2;
    this.phaseT++;
    if (f1.speechT > 0) f1.speechT--; else f1.speech = null;
    if (f2.speechT > 0) f2.speechT--; else f2.speech = null;
    if (f1.hitFlash > 0) f1.hitFlash--;
    if (f2.hitFlash > 0) f2.hitFlash--;
    this.decayHype();

    if (this.cine) { this.stepCine(); return; }

    switch (this.phase) {
      case 'intro': {
        if (this.phaseT === 60) sfx.round();
        if (this.phaseT === 180) sfx.fight();
        if (this.phaseT > 200) {
          this.phase = 'fight'; this.phaseT = 0;
          f1.state = 'idle'; f2.state = 'idle';
        }
        return;
      }
      case 'roundEnd': {
        this.updateBodies();
        if (this.phaseT > 220) {
          if (f1.rounds >= 2 || f2.rounds >= 2) {
            this.phase = 'matchEnd'; this.phaseT = 0;
            this.matchWinner = f1.rounds >= 2 ? f1 : f2;
            const loser = this.matchWinner === f1 ? f2 : f1;
            this.matchWinner.state = 'win'; loser.state = 'down';
            if (!this.recorded) {
              this.recorded = true;
              recordFight({
                winner: this.matchWinner.cfg.name, loser: loser.cfg.name,
                finisher: this.lastHitBy.move || 'TIMEOUT', perfect: this.matchWinner.hp >= 99,
                arena: this.arenaCode ?? 'OFFLINE',
              });
              this.pushTicker(`LIVE: ${loser.cfg.name} just got destroyed by ${this.lastHitBy.viaBomb ? 'a SCANDAL BOMB' : this.matchWinner.cfg.name} in arena ${this.arenaCode ?? 'OFFLINE'}`);
            }
          } else {
            this.round++; this.timer = 60 * 60; this.phase = 'intro'; this.phaseT = 140;
            f1.resetRound(420, 1); f2.resetRound(860, -1);
            f1.state = 'intro'; f2.state = 'intro';
            sfx.round();
          }
        }
        return;
      }
      case 'matchEnd': {
        this.updateBodies();
        return;
      }
    }

    // fight phase
    if (this.timer > 0) this.timer--;
    const pad1 = p1;
    const pad2 = this.mode === 'cpu' ? this.ai(f2, f1) : p2;

    this.updateFighter(f1, f2, pad1);
    this.updateFighter(f2, f1, pad2);

    // face each other
    if (!f1.busy || f1.state === 'idle' || f1.state === 'walk') f1.facing = f2.x >= f1.x ? 1 : -1;
    if (!f2.busy || f2.state === 'idle' || f2.state === 'walk') f2.facing = f1.x >= f2.x ? 1 : -1;

    this.updateBodies();
    this.checkHits(f1, f2);
    this.checkHits(f2, f1);

    // combo decay
    for (const f of [f1, f2]) {
      if (f.comboT > 0) f.comboT--; else f.combo = 0;
      if (f.readyFlash > 0) f.readyFlash--;
    }

    // round end conditions
    if (f1.hp <= 0 || f2.hp <= 0 || this.timer <= 0) {
      let winner: Fighter | null = null;
      if (f1.hp <= 0 && f2.hp <= 0) winner = f1.hp === f2.hp ? null : (f1.hp > f2.hp ? f1 : f2);
      else if (f1.hp <= 0) winner = f2; else if (f2.hp <= 0) winner = f1;
      else winner = f1.hp >= f2.hp ? f1 : f2;
      if (winner) {
        winner.rounds++;
        winner.state = 'win';
        const loser = winner === f1 ? f2 : f1;
        if (loser.hp <= 0) {
          loser.state = 'ko';
          this.koStamp = 200; this.slowmo = 130; this.shake = 20;
          this.zoom = 1.35; this.zoomTX = loser.x; this.zoomTY = FLOOR_Y - 100;
          sfx.ko();
        } else loser.state = 'idle';
        if (winner.hp > 60 && loser.hp <= 0 && Math.random() < 0.5) {
          winner.speech = winner.cfg.tauntLines[Math.floor(Math.random() * winner.cfg.tauntLines.length)];
          winner.speechT = 160;
        }
      } else { f1.state = 'idle'; f2.state = 'idle'; }
      this.phase = 'roundEnd'; this.phaseT = 0;
      this.koSlow = true;
    }
  }

  decayHype() { this.hype[0] = Math.max(0, this.hype[0] - 0.05); this.hype[1] = Math.max(0, this.hype[1] - 0.05); }

  updateBodies() {
    for (const f of [this.f1, this.f2]) {
      f.x += f.vx; f.vx *= f.onGround ? 0.7 : 0.98;
      if (!f.onGround) {
        f.vy += GRAV; f.y += f.vy;
        if (f.y >= FLOOR_Y) {
          f.y = FLOOR_Y; f.onGround = true; f.vy = 0;
          if (f.state === 'attack' && f.move?.startsWith('air')) { f.state = 'idle'; f.move = null; }
          if (f.state === 'down') { /* stay down briefly then rise */ f.stateT = Math.max(f.stateT, 40); }
          this.burst(f.x, FLOOR_Y, 5, '#888', 2);
        }
      }
      f.x = Math.max(70, Math.min(W - 70, f.x));
      if (f.stateT > 0 && f.state !== 'attack' && f.state !== 'cinematic') {
        f.stateT--;
        if (f.stateT === 0 && ['hit', 'blockstun', 'grabbed'].includes(f.state)) f.state = 'idle';
        if (f.stateT === 0 && f.state === 'down' && f.hp > 0) f.state = 'idle';
      }
    }
    // push apart
    const f1 = this.f1, f2 = this.f2;
    if (Math.abs(f1.x - f2.x) < 80 && f1.state !== 'grabbed' && f2.state !== 'grabbed' && f1.onGround && f2.onGround) {
      const push = (80 - Math.abs(f1.x - f2.x)) / 2 * Math.sign(f1.x - f2.x || 1);
      f1.x += push * 0.5; f2.x -= push * 0.5;
    }
  }

  updateFighter(f: Fighter, opp: Fighter, pad: Pad) {
    switch (f.state) {
      case 'idle': case 'walk': case 'crouch': case 'jump': case 'block': {
        const toward = f.facing;
        // crouch
        f.crouch = pad.down && f.onGround;
        f.blocking = f.onGround && !f.crouch && ((toward === 1 && pad.left) || (toward === -1 && pad.right));
        const lowBlock = f.onGround && f.crouch && ((toward === 1 && pad.left) || (toward === -1 && pad.right));
        if (lowBlock) f.blocking = true;

        if (f.onGround) {
          if (pad.up) { f.vy = -f.cfg.jumpV; f.onGround = false; f.state = 'jump'; sfx.whoosh(); }
          else if (f.crouch) f.state = 'crouch';
          else if (pad.left || pad.right) {
            const dir = pad.right ? 1 : -1;
            const blockingNow = dir !== toward && f.blocking;
            f.vx = dir * f.cfg.walkSpeed * (blockingNow ? 0.4 : 1);
            f.state = f.blocking ? 'block' : 'walk';
          } else { f.vx = 0; f.state = f.blocking ? 'block' : 'idle'; }
        }
        // attacks
        if (pad.punch || pad.kick || pad.grab || pad.super || pad.bomb) {
          this.tryAttack(f, opp, pad);
        }
        break;
      }
      case 'attack': {
        const m = f.moveDef!;
        f.movePhase = Math.min(1, f.stateT >= 0 ? (m.startup + m.active + m.recovery - f.stateT) / (m.startup + m.active + m.recovery) : 0);
        if (f.stateT > 0) f.stateT--;
        // lunge during active
        const elapsed = m.startup + m.active + m.recovery - f.stateT;
        if (m.lunge && elapsed > m.startup && elapsed <= m.startup + m.active) f.x += f.facing * m.lunge * 0.6;
        // air attack ends on landing
        if (!f.onGround && f.move?.startsWith('air')) { /* wait for landing */ }
        if (f.stateT <= 0) { f.state = 'idle'; f.move = null; f.movePhase = 0; }
        else if (f.onGround && elapsed > m.startup + m.active) {
          // chain window
          const chain = m.chains;
          if (chain) {
            if (pad.punch && chain.punch) this.startMove(f, chain.punch);
            else if (pad.kick && chain.kick) this.startMove(f, chain.kick);
          }
        }
        break;
      }
      case 'down': case 'hit': case 'blockstun': case 'grabbed': case 'ko': case 'win': case 'intro': case 'cinematic': break;
    }
  }

  tryAttack(f: Fighter, opp: Fighter, pad: Pad) {
    if (pad.bomb && f.bombReady && !f.bombUsed) { this.startScandal(f, opp); return; }
    if (pad.super && f.meter >= 100) { this.startSuper(f, opp); return; }
    if (!f.onGround) {
      if (pad.punch) this.startMove(f, 'airPunch');
      else if (pad.kick) this.startMove(f, 'airKick');
      return;
    }
    if (pad.grab) {
      if (Math.abs(opp.x - f.x) < RANGE && opp.onGround && opp.state !== 'down' && opp.state !== 'ko') {
        this.startMove(f, 'grab');
      } else this.startMove(f, 'jab');
      return;
    }
    // forward+button = special (held direction toward opponent)
    const fwd = (f.facing === 1 && pad.right) || (f.facing === -1 && pad.left);
    if (pad.punch) {
      if (f.crouch) this.startMove(f, 'lowJab');
      else if (fwd) this.startMove(f, 'special1');
      else this.startMove(f, 'jab');
    } else if (pad.kick) {
      if (f.crouch) this.startMove(f, 'sweep');
      else if (fwd) this.startMove(f, 'special2');
      else this.startMove(f, 'kick');
    }
  }

  startMove(f: Fighter, name: string) {
    const m = MOVES[name];
    if (!m) return;
    f.state = 'attack'; f.move = name; f.hasHit = false;
    f.stateT = m.startup + m.active + m.recovery;
    f.movePhase = 0;
    if (name !== 'airPunch' && name !== 'airKick') sfx.whoosh();
  }

  checkHits(att: Fighter, def: Fighter) {
    if (att.state !== 'attack' || att.hasHit || !att.move) return;
    const m = att.moveDef!;
    const elapsed = m.startup + m.active + m.recovery - att.stateT;
    if (elapsed < m.startup || elapsed > m.startup + m.active) return;
    const reach = att.move === 'grab' ? RANGE * 0.9 : RANGE + (m.lunge ? 30 : 0);
    const inX = (def.x - att.x) * att.facing;
    if (inX < -20 || inX > reach) return;
    if (Math.abs(def.y - att.y) > 140) return;
    att.hasHit = true;

    // grab = unblockable
    if (att.move === 'grab') {
      this.applyHit(att, def, m, false, true);
      return;
    }
    // blocked? high/mid blockable standing, low only crouch-blocking
    const blocked = def.blocking && def.onGround &&
      (m.height === 'low' ? def.crouch : true);
    this.applyHit(att, def, m, blocked, false);
  }

  applyHit(att: Fighter, def: Fighter, m: typeof MOVES[string], blocked: boolean, isGrab: boolean) {
    const name = att.cfg.moveNames[att.move!] ?? att.move!.toUpperCase() + '!';
    if (blocked) {
      def.state = 'blockstun'; def.stateT = m.blockstun;
      def.meter = Math.min(100, def.meter + 3);
      att.meter = Math.min(100, att.meter + 2);
      this.burst(def.x + att.facing * -10, def.y - 100, 6, '#9cf', 3);
      this.floaters.push({ x: def.x, y: def.y - 200, vy: -1, life: 40, text: 'BLOCKED!', color: '#9cf', size: 30 });
      sfx.block(); this.hitstop = 3;
      return;
    }
    const dmg = m.damage;
    def.hp = Math.max(0, def.hp - dmg);
    def.hitFlash = 8;
    att.meter = Math.min(100, att.meter + 8);
    def.meter = Math.min(100, def.meter + 4);
    att.combo++; att.comboT = 120;
    if (att.combo >= 3 && !att.bombReady && !att.bombUsed) {
      att.bombReady = true; att.readyFlash = 240;
      this.pushTicker(`BREAKING: ${att.cfg.name} lawyers release devastating documents — SCANDAL READY`);
      sfx.kaching();
    }
    if (isGrab && !att.bombReady && !att.bombUsed) {
      att.bombReady = true; att.readyFlash = 240;
      this.pushTicker(`BREAKING: ${att.cfg.name} gets handsy — SCANDAL READY`);
      sfx.kaching();
    }
    this.lastHitBy = { f: att, move: name, viaBomb: false };

    def.state = 'hit'; def.stateT = m.hitstun;
    def.vx = att.facing * (m.push ?? 2) * 1.6;
    if (m.knockdown || isGrab) {
      def.state = 'down'; def.stateT = 45;
      def.vy = -(m.launch ?? 5); def.onGround = false;
      this.shake = Math.max(this.shake, 10);
    }
    if (def.hp <= 0) def.state = 'ko';

    // juice
    const hx = def.x - att.facing * 30, hyy = def.y - 110;
    this.burst(hx, hyy, 14, '#ffd23d', 4);
    this.burst(hx, hyy, 8, '#fff', 3);
    this.floaters.push({ x: def.x + (Math.random() * 30 - 15), y: def.y - 180, vy: -1.6, life: 55, text: `${dmg}`, color: '#ffe14d', size: 34 });
    if (att.combo >= 2) this.floaters.push({ x: att.x, y: att.y - 230, vy: -0.8, life: 50, text: `${att.combo} HIT COMBO!`, color: '#ff7a3d', size: 30 });
    this.callouts.push({ life: 70, text: name, color: att.cfg.accent });
    if (this.callouts.length > 2) this.callouts.shift();
    this.hitstop = m.damage >= 10 ? 7 : 4;
    this.shake = Math.max(this.shake, m.damage >= 10 ? 12 : 6);
    m.damage >= 10 ? sfx.heavy() : (att.move === 'jab' || att.move === 'lowJab' ? sfx.slap() : sfx.punch());
    att.squashT = 6;
  }

  // ---------- SUPERS & SCANDAL ----------
  startSuper(f: Fighter, opp: Fighter) {
    f.meter = 0;
    const blocked = opp.blocking && opp.onGround;
    this.cine = { kind: 'super', owner: f, target: opp, t: 0, dur: 210, blocked, applied: false };
    f.state = 'cinematic'; opp.state = 'cinematic';
    this.pushTicker(`DEVELOPING: ${f.cfg.name} deploys ${f.cfg.superName}`);
    sfx.drum();
  }

  startScandal(f: Fighter, opp: Fighter) {
    f.bombUsed = true; f.bombReady = false;
    const target = opp;
    this.cine = { kind: 'scandal', owner: f, target, t: 0, dur: 260, blocked: false, applied: false, headl: target.cfg.scandal.headline };
    f.state = 'cinematic'; target.state = 'cinematic';
    this.pushTicker(`EXTRA EXTRA: ${target.cfg.scandal.headline}`);
    sfx.stamp();
  }

  stepCine() {
    const c = this.cine!;
    c.t++;
    const { owner, target } = c;
    // Jensen super: target (and the crowd) bow to the descending GPU
    target.cineBow = c.kind === 'super' && owner.cfg.id === 'jensen' && c.t > 60 && c.t < 165;
    const dmgAt = c.kind === 'super' ? 150 : 200;
    if (!c.applied && c.t >= dmgAt) {
      c.applied = true;
      const dmg = c.kind === 'super' ? (c.blocked ? 6 : 30) : 22;
      target.hp = Math.max(0, target.hp - dmg);
      target.hitFlash = 10;
      this.lastHitBy = { f: owner, move: c.kind === 'super' ? owner.cfg.superName : 'SCANDAL BOMB', viaBomb: c.kind === 'scandal' };
      this.shake = 22; this.hitstop = 6;
      this.burst(target.x, target.y - 110, 26, '#ffb13d', 6);
      this.burst(target.x, target.y - 110, 16, '#fff', 4);
      this.floaters.push({ x: target.x, y: target.y - 190, vy: -1.4, life: 60, text: `${dmg}`, color: '#ffe14d', size: 44 });
      sfx.explosion();
      if (c.blocked) this.floaters.push({ x: target.x, y: target.y - 240, vy: -1, life: 80, text: 'BLOCKED!', color: '#9cf', size: 52 });
      if (target.hp <= 0) target.state = 'ko';
      else { target.state = 'down'; target.stateT = 50; target.vy = -6; target.onGround = false; }
    }
    if (c.t >= c.dur) {
      target.cineBow = false;
      owner.state = 'idle'; owner.stateT = 0;
      if (target.hp > 0 && target.state === 'cinematic') { target.state = 'idle'; }
      if (target.hp <= 0) target.state = 'ko';
      this.cine = null;
    }
  }

  // ---------- AI ----------
  ai(f: Fighter, opp: Fighter): Pad {
    const d = this.diff;
    const pad = emptyPad();
    f.aiTimer--;
    const dist = Math.abs(opp.x - f.x);
    const towardLeft = opp.x < f.x;

    // react to incoming attack
    if (opp.state === 'attack' && opp.moveDef && dist < 260 && Math.random() < d.block) {
      const m = opp.moveDef;
      const elapsed = m.startup + m.active + m.recovery - opp.stateT;
      if (elapsed < m.startup + 2) {
        pad.left = towardLeft ? false : true; pad.right = towardLeft ? true : false;
        if (m.height === 'low') pad.down = true;
        return pad;
      }
    }
    // super / bomb when available
    if (f.bombReady && !f.bombUsed && Math.random() < 0.02 * d.superChance * 3) { pad.bomb = true; return pad; }
    if (f.meter >= 100 && Math.random() < 0.012 * d.superChance * 3) { pad.super = true; return pad; }

    if (f.aiTimer <= 0) {
      f.aiTimer = Math.floor(d.reaction * 60) + 10;
      const r = Math.random();
      if (dist > 320) f.aiPlan = r < 0.8 ? 'approach' : 'wait';
      else if (dist > RANGE) f.aiPlan = r < d.aggression ? 'approach' : (r < d.aggression + 0.15 ? 'jumpin' : 'wait');
      else f.aiPlan = r < d.aggression ? 'attack' : (r < d.aggression + d.block * 0.4 ? 'retreat' : 'wait');
    }
    switch (f.aiPlan) {
      case 'approach': if (towardLeft) pad.left = true; else pad.right = true; break;
      case 'retreat': if (towardLeft) pad.right = true; else pad.left = true; break;
      case 'jumpin': if (towardLeft) pad.left = true; else pad.right = true; if (f.onGround && Math.random() < 0.3) pad.up = true; if (!f.onGround && Math.random() < 0.3) pad.kick = true; break;
      case 'attack': {
        const r = Math.random();
        if (dist < 70 && r < 0.2) pad.grab = true;
        else if (r < 0.45) pad.punch = true;
        else if (r < 0.7) pad.kick = true;
        else if (r < 0.85 && dist < 150) { pad.down = true; pad.kick = true; }
        else pad.punch = true;
        f.aiPlan = 'wait'; f.aiTimer = 20;
        break;
      }
    }
    // punish: opponent whiffing recovery
    if (opp.state === 'attack' && opp.stateT < (opp.moveDef?.recovery ?? 0) - 4 && dist < RANGE && Math.random() < d.punish * 0.2) {
      pad.punch = Math.random() < 0.5; pad.kick = !pad.punch;
    }
    return pad;
  }

  // ---------- FX ----------
  burst(x: number, y: number, n: number, color: string, speed: number, shape: 'circ' | 'rect' = 'circ') {
    for (let i = 0; i < n; i++) {
      if (this.particles.length > 220) this.particles.shift();
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random());
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 1, life: 24 + Math.random() * 20, max: 44, size: 3 + Math.random() * 5, color, grav: 0.25, shape });
    }
  }
  confetti(x: number, y: number, n: number) {
    const cols = ['#ff5b5b', '#ffe14d', '#6ee06e', '#5bb8ff', '#ff8ee0'];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 4;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 3, life: 60, max: 60, size: 5, color: cols[i % 5], grav: 0.15, shape: 'rect' });
    }
  }

  updateFx() {
    for (const p of this.particles) { p.x += p.vx; p.y += p.vy; p.vy += p.grav ?? 0; p.life--; }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const f of this.floaters) { f.y += f.vy; f.life--; }
    this.floaters = this.floaters.filter(f => f.life > 0);
    for (const c of this.callouts) c.life--;
    this.callouts = this.callouts.filter(c => c.life > 0);
    for (const e of this.emojis) { e.y += e.vy; e.life--; }
    this.emojis = this.emojis.filter(e => e.life > 0);
    for (const tm of this.tomatoes) {
      if (tm.hit) continue;
      tm.x += tm.vx;
      const target = tm.side === 1 ? this.f2 : this.f1; // thrown AT the opposing fighter
      if (Math.abs(tm.x - target.x) < 40 && !tm.hit) {
        tm.hit = true;
        if (target.hp > 0 && this.phase === 'fight') target.hp = Math.max(0, target.hp - 0.3);
        this.burst(target.x, target.y - 100, 8, '#e04040', 3);
        sfx.tomato();
      }
    }
    this.tomatoes = this.tomatoes.filter(t => !t.hit && t.x > -40 && t.x < W + 40);
    for (const l of this.leaks) l.t--;
    this.leaks = this.leaks.filter(l => l.t > 0);
    // ease zoom back
    if (!this.koSlow) this.zoom += (1 - this.zoom) * 0.08;
  }

  // ---------- DRAW ----------
  draw(ctx: CanvasRenderingContext2D) {
    const t = this.t / 60;
    const r = getR3D();
    if (r) {
      // 3D mode: erase the black fill from the scene manager so the WebGL
      // canvas behind us shows through; draw only FX/HUD overlays here.
      ctx.clearRect(0, 0, W, H);
      r.update(this);
      this.drawOverlayFx(ctx);
    } else {
      const sx = (Math.random() - 0.5) * this.shake, sy = (Math.random() - 0.5) * this.shake;
      ctx.save();
      if (this.zoom > 1.01) {
        ctx.translate(W / 2, H / 2); ctx.scale(this.zoom, this.zoom);
        ctx.translate(-this.zoomTX, -Math.min(this.zoomTY, 500));
      }
      drawStage(ctx, this.stage, t, sx, sy);
      const order = this.f1.y >= this.f2.y ? [this.f2, this.f1] : [this.f1, this.f2];
      for (const f of order) this.drawF(ctx, f, t);
      this.drawOverlayFx(ctx);
      ctx.restore();
    }

    // cinematic overlay
    if (this.cine) this.drawCine(ctx);

    // speech bubbles
    for (const f of [this.f1, this.f2]) if (f.speech) this.bubble(ctx, f.x, f.y - 250, f.speech);

    // floaters + callouts
    for (const fl of this.floaters) {
      ctx.globalAlpha = Math.min(1, fl.life / 25);
      ctx.font = `${fl.size}px Bangers, Impact`; ctx.textAlign = 'center';
      ctx.strokeStyle = '#000'; ctx.lineWidth = 5; ctx.strokeText(fl.text, fl.x, fl.y);
      ctx.fillStyle = fl.color; ctx.fillText(fl.text, fl.x, fl.y);
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < this.callouts.length; i++) {
      const c = this.callouts[i];
      const pop = c.life > 60 ? 1 + (70 - c.life) * 0.08 : 1;
      ctx.save();
      ctx.translate(W / 2, 200 + i * 52); ctx.scale(pop, pop); ctx.rotate(-0.03);
      ctx.font = '46px Bangers, Impact'; ctx.textAlign = 'center';
      ctx.strokeStyle = '#000'; ctx.lineWidth = 7; ctx.strokeText(c.text, 0, 0);
      ctx.fillStyle = c.color; ctx.fillText(c.text, 0, 0);
      ctx.restore();
    }

    this.drawHUD(ctx);

    // round intro / KO stamps
    if (this.phase === 'intro') {
      const sec = this.phaseT;
      if (sec < 140) this.stampText(ctx, `ROUND ${this.round}`, W / 2, 320, 90, '#ffe14d');
      else if (sec < 200) this.stampText(ctx, 'FIGHT!', W / 2, 320, 110, '#ff4040');
    }
    if (this.koStamp > 0) this.stampText(ctx, 'K.O.!', W / 2, 340, 150, '#ff2b2b');
    if (this.phase === 'matchEnd' && this.matchWinner) {
      const mw = this.matchWinner;
      this.stampText(ctx, `${mw.cfg.name} WINS!`, W / 2, 300, 70, '#ffe14d');
      ctx.font = '30px Bangers, Impact'; ctx.textAlign = 'center';
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 5;
      const line = `"${mw.cfg.winLine}"`;
      ctx.strokeText(line, W / 2, 380); ctx.fillText(line, W / 2, 380);
      ctx.font = '26px Bangers, Impact';
      ctx.fillStyle = '#ffe14d';
      ctx.fillText('ENTER — REMATCH    BACKSPACE — CHARACTER SELECT', W / 2, 500);
    }
    // crowd-leak mini newspapers
    for (const l of this.leaks) this.drawLeak(ctx, l);
    this.drawTicker(ctx);
    // scanlines (2D mode only — 3D stays crisp)
    if (!r) {
      ctx.fillStyle = 'rgba(0,0,0,.06)';
      for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
    }
  }

  drawLeak(ctx: CanvasRenderingContext2D, l: { f: Fighter; t: number; by: string; headl: string }) {
    const { f } = l;
    const pop = Math.min(1, (130 - l.t) / 10);
    const alpha = l.t < 20 ? l.t / 20 : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(f.x, f.y - 280 - (130 - l.t) * 0.3);
    ctx.rotate(-0.06 * pop);
    ctx.scale(pop, pop);
    // mini newspaper card
    ctx.fillStyle = '#f2ecd8'; ctx.fillRect(-150, -70, 300, 140);
    ctx.strokeStyle = '#333'; ctx.lineWidth = 3; ctx.strokeRect(-150, -70, 300, 140);
    ctx.fillStyle = '#111'; ctx.textAlign = 'center';
    ctx.font = '14px Georgia'; ctx.fillText('THE SILICON GAZETTE', 0, -48);
    ctx.fillRect(-140, -40, 280, 2);
    ctx.font = 'bold 17px Georgia';
    // wrap headline
    const words = l.headl.split(' ');
    let l1 = '', l2 = '', l3 = '';
    for (const w of words) {
      if ((l1 + ' ' + w).length < 26) l1 += ' ' + w;
      else if ((l2 + ' ' + w).length < 26) l2 += ' ' + w;
      else l3 += ' ' + w;
    }
    ctx.fillText(l1.trim(), 0, -16); ctx.fillText(l2.trim(), 0, 6); ctx.fillText(l3.trim().slice(0, 26), 0, 28);
    ctx.font = '14px Bangers, Impact'; ctx.fillStyle = '#c22';
    ctx.fillText(`LEAKED BY ${l.by}`, 0, 52);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // particles / tomatoes / crowd emojis — drawn in 2D in both render modes
  drawOverlayFx(ctx: CanvasRenderingContext2D) {
    for (const p of this.particles) {
      ctx.globalAlpha = Math.min(1, p.life / 20);
      ctx.fillStyle = p.color;
      if (p.shape === 'rect') ctx.fillRect(p.x, p.y, p.size, p.size * 0.6);
      else { ctx.beginPath(); ctx.arc(p.x, p.y, p.size * 0.6, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
    for (const tm of this.tomatoes) {
      ctx.fillStyle = '#e04040'; ctx.beginPath(); ctx.arc(tm.x, tm.y, 11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3a8a3a'; ctx.fillRect(tm.x - 2, tm.y - 14, 5, 6);
    }
    for (const e of this.emojis) {
      ctx.globalAlpha = Math.min(1, e.life / 40);
      ctx.font = '30px serif'; ctx.textAlign = 'center';
      ctx.fillText(e.ch, e.x, e.y);
    }
    ctx.globalAlpha = 1;
  }

  drawF(ctx: CanvasRenderingContext2D, f: Fighter, t: number) {
    let st: Pose['state'] = 'idle';
    if (f.state === 'walk') st = 'walk';
    else if (f.state === 'jump' || (!f.onGround && f.state !== 'down' && f.state !== 'ko')) st = 'jump';
    else if (f.state === 'crouch') st = 'crouch';
    else if (f.state === 'attack') st = 'attack';
    else if (f.state === 'hit' || f.state === 'grabbed') st = 'hit';
    else if (f.state === 'block' || f.state === 'blockstun') st = 'block';
    else if (f.state === 'down' || f.state === 'ko') st = 'down';
    else if (f.state === 'win') st = 'win';
    else if (f.state === 'intro') st = 'intro';
    else if (f.state === 'cinematic') st = f === this.cine?.owner ? 'attack' : 'hit';
    const squash = f.squashT > 0 ? (f.squashT--, 1.08) : 1;
    drawFighter(ctx, f.cfg, {
      x: f.x, y: f.y, facing: f.facing, t, state: st,
      moveKind: f.moveKind, movePhase: f.movePhase,
      hitFlash: f.hitFlash > 0, squashX: squash, squashY: f.state === 'hit' ? 0.92 : 1,
    });
    // scandal ready icon
    if (f.bombReady) {
      const fl = Math.sin(t * 12) > 0 ? '#ff4040' : '#ffe14d';
      ctx.font = '20px Bangers, Impact'; ctx.textAlign = 'center';
      ctx.fillStyle = fl;
      ctx.fillText('💣', f.x, f.y - 250);
    }
  }

  bubble(ctx: CanvasRenderingContext2D, x: number, y: number, text: string) {
    ctx.font = '20px Bangers, Impact';
    const w = Math.min(340, ctx.measureText(text).width + 26);
    const bx = Math.max(w / 2 + 10, Math.min(W - w / 2 - 10, x));
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#222'; ctx.lineWidth = 3;
    ctx.beginPath();
    (ctx as any).roundRect?.(bx - w / 2, y - 34, w, 42, 12) ?? ctx.rect(bx - w / 2, y - 34, w, 42);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(bx - 10, y + 8); ctx.lineTo(bx + 14, y + 8); ctx.lineTo(x, y + 30); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#111'; ctx.textAlign = 'center';
    ctx.fillText(text, bx, y - 6, w - 16);
  }

  stampText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(-0.05);
    ctx.font = `${size}px Bangers, Impact`; ctx.textAlign = 'center';
    ctx.strokeStyle = '#000'; ctx.lineWidth = size * 0.12; ctx.strokeText(text, 0, 0);
    ctx.fillStyle = color; ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  drawHUD(ctx: CanvasRenderingContext2D) {
    const t = this.t / 60;
    // HP bars (slanted)
    this.hpBar(ctx, this.f1, 40, 36, 1, t);
    this.hpBar(ctx, this.f2, W - 40, 36, -1, t);
    // timer
    ctx.font = '52px Bangers, Impact'; ctx.textAlign = 'center';
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 6;
    const secs = Math.ceil(this.timer / 60);
    ctx.strokeText(`${secs}`, W / 2, 76); ctx.fillStyle = secs <= 10 ? '#ff4040' : '#fff'; ctx.fillText(`${secs}`, W / 2, 76);
    // round pips
    for (const [f, dir] of [[this.f1, 1], [this.f2, -1]] as const) {
      for (let i = 0; i < 2; i++) {
        const px = dir === 1 ? 470 - i * 26 : W - 470 + i * 26;
        ctx.fillStyle = i < f.rounds ? '#ffe14d' : 'rgba(255,255,255,.2)';
        ctx.beginPath(); ctx.arc(px, 30, 9, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.stroke();
      }
    }
    // super meters
    this.meterBar(ctx, this.f1, 40, 96, 1, t);
    this.meterBar(ctx, this.f2, W - 40, 96, -1, t);
    // scandal icons
    for (const [f, x] of [[this.f1, 60], [this.f2, W - 60]] as const) {
      if (f.bombReady) {
        ctx.font = '18px Bangers, Impact'; ctx.textAlign = x < W / 2 ? 'left' : 'right';
        ctx.fillStyle = Math.sin(t * 10) > 0 ? '#ff4040' : '#ffe14d';
        ctx.fillText('SCANDAL READY! (U)', x, 150);
      } else if (f.bombUsed) {
        ctx.font = '15px Bangers, Impact'; ctx.textAlign = x < W / 2 ? 'left' : 'right';
        ctx.fillStyle = 'rgba(255,255,255,.3)';
        ctx.fillText('scandal spent', x, 150);
      }
    }
    // crowd hype bars + presence + QR
    if (this.arenaCode) {
      for (const i of [0, 1]) {
        const x = i === 0 ? 60 : W - 60;
        ctx.fillStyle = 'rgba(255,255,255,.15)';
        ctx.fillRect(i === 0 ? x : x - 110, 620, 110, 8);
        ctx.fillStyle = i === 0 ? '#ff7a3d' : '#5bb8ff';
        ctx.fillRect(i === 0 ? x : x - 110, 620, this.hype[i] * 1.1, 8);
      }
      ctx.font = '15px Bangers, Impact'; ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd23d';
      ctx.fillText(`CROWD HYPE    ${this.arena?.presence ? Math.max(0, this.arena.presence - 1) + ' phones' : ''}`, W / 2, 632);
      ctx.fillStyle = '#ffe14d'; ctx.font = '20px Bangers, Impact';
      ctx.fillText(`JOIN THE CROWD: ARENA ${this.arenaCode}`, W / 2, 656);
      if (this.qrCanvas) ctx.drawImage(this.qrCanvas, W - 118, 640, 96, 96);
    }
    // Bottom controls legend bar so moves are always crystal clear during the fight
    if (!this.cine) {
      const y = H - 70;
      ctx.save();
      ctx.fillStyle = 'rgba(5, 7, 15, 0.82)';
      ctx.fillRect(16, y, 560, 24);
      ctx.strokeStyle = 'rgba(32, 232, 255, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(16, y, 560, 24);
      ctx.font = '15px "Bebas Neue", Impact, sans-serif';
      ctx.textAlign = 'left';
      const items: [string, string, boolean][] = [
        ['A/D', 'MOVE', false],
        ['W', 'JUMP', false],
        ['S', 'CROUCH', false],
        ['J', 'PUNCH', false],
        ['K', 'KICK', false],
        ['I', 'GRAB', false],
        ['L', 'SUPER', this.f1.meter >= 100],
        ['U', 'SCANDAL', this.f1.bombReady],
      ];
      let cx = 24;
      for (const [k, lbl, hot] of items) {
        ctx.fillStyle = hot ? '#ffe14d' : '#20e8ff';
        ctx.fillText(`[${k}]`, cx, y + 17);
        cx += ctx.measureText(`[${k}]`).width + 3;
        ctx.fillStyle = hot ? '#ffe14d' : '#cbd5e1';
        ctx.fillText(lbl, cx, y + 17);
        cx += ctx.measureText(lbl).width + 11;
      }
      ctx.restore();
    }
  }

  hpBar(ctx: CanvasRenderingContext2D, f: Fighter, x: number, y: number, dir: 1 | -1, _t: number) {
    const w = 430, h = 26;
    ctx.save();
    ctx.transform(1, 0, dir * -0.25, 1, 0, 0);
    const bx = dir === 1 ? x : x - w;
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(bx - 4, y - 4, w + 8, h + 8);
    ctx.fillStyle = '#4a0e0e'; ctx.fillRect(bx, y, w, h);
    // damage trail
    const trail = f.hp + Math.min(30, (100 - f.hp) * 0.6);
    ctx.fillStyle = '#c23b3b'; ctx.fillRect(bx, y, w * (trail / 100), h);
    const grad = ctx.createLinearGradient(bx, y, bx + w, y);
    grad.addColorStop(0, f.hp > 30 ? '#5ee05e' : '#e05e5e');
    grad.addColorStop(1, f.hp > 30 ? '#b8ff6e' : '#ff9a5e');
    ctx.fillStyle = grad; ctx.fillRect(bx, y, w * (Math.max(0, f.hp) / 100), h);
    ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.strokeRect(bx, y, w, h);
    ctx.restore();
    // name
    ctx.font = '24px Bangers, Impact';
    ctx.textAlign = dir === 1 ? 'left' : 'right';
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 4;
    const nx = dir === 1 ? x + 6 : x - 6;
    ctx.strokeText(f.cfg.name, nx, y + h + 24); ctx.fillStyle = f.cfg.accent; ctx.fillText(f.cfg.name, nx, y + h + 24);
  }

  meterBar(ctx: CanvasRenderingContext2D, f: Fighter, x: number, y: number, dir: 1 | -1, t: number) {
    const w = 280, h = 13;
    const bx = dir === 1 ? x : x - w;
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(bx - 3, y - 3, w + 6, h + 6);
    ctx.fillStyle = '#1a2a4a'; ctx.fillRect(bx, y, w, h);
    const full = f.meter >= 100;
    const pulse = full ? 0.7 + Math.sin(t * 10) * 0.3 : 0.8;
    ctx.fillStyle = full ? `rgba(255,225,77,${pulse})` : '#3d9bff';
    ctx.fillRect(bx, y, w * (f.meter / 100), h);
    if (full) {
      ctx.font = '16px Bangers, Impact'; ctx.textAlign = dir === 1 ? 'left' : 'right';
      ctx.fillStyle = `rgba(255,225,77,${pulse})`;
      ctx.fillText('SUPER READY (L)', dir === 1 ? bx : bx + w, y - 5);
    }
  }

  drawTicker(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = 'rgba(10,8,14,.88)'; ctx.fillRect(0, H - 42, W, 42);
    ctx.fillStyle = '#e04040'; ctx.fillRect(0, H - 42, 130, 42);
    ctx.font = '22px Bangers, Impact'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.fillText('LIVE', 65, H - 14);
    ctx.textAlign = 'left'; ctx.font = '21px Bebas Neue, Impact';
    ctx.fillStyle = '#ffe14d';
    const text = this.tickerText.join('   •   ') + '   •   ';
    ctx.fillText(text, this.tickerX, H - 13);
    ctx.fillText(text, this.tickerX + ctx.measureText(text).width + 30, H - 13);
  }

  // ---------- CINEMATIC RENDERING ----------
  drawCine(ctx: CanvasRenderingContext2D) {
    const c = this.cine!;
    const t = c.t / 60;
    ctx.fillStyle = `rgba(0,0,0,${Math.min(0.75, c.t / 20 * 0.75)})`;
    ctx.fillRect(0, 0, W, H);
    if (c.kind === 'super') this.drawSuperCine(ctx, c, t);
    else this.drawScandalCine(ctx, c, t);
  }

  drawSuperCine(ctx: CanvasRenderingContext2D, c: Cine, t: number) {
    const { owner, target } = c;
    // cut-in panel 0-1s
    if (c.t < 60) {
      const slide = Math.min(1, c.t / 14);
      ctx.save();
      ctx.translate(W / 2 - (1 - slide) * W, 130); ctx.rotate(-0.04);
      ctx.fillStyle = owner.cfg.accent; ctx.fillRect(-620, -70, 1240, 140);
      ctx.fillStyle = '#000'; ctx.fillRect(-620, -70, 1240, 8); ctx.fillRect(-620, 62, 1240, 8);
      ctx.font = '58px Bangers, Impact'; ctx.textAlign = 'center';
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 7;
      ctx.strokeText(`${owner.cfg.name}: ${owner.cfg.superName}`, 0, 18);
      ctx.fillText(`${owner.cfg.name}: ${owner.cfg.superName}`, 0, 18);
      ctx.restore();
    }
    const tx = target.x, ty = target.y;
    switch (owner.cfg.id) {
      case 'husk': {
        // rocket rises behind, arcs into target
        const rt = Math.max(0, (c.t - 50) / 60);
        const rx = owner.x - owner.facing * 200 + rt * (tx - (owner.x - owner.facing * 200));
        const ry = ty - 40 - Math.sin(Math.min(1, rt) * Math.PI) * 380 + rt * 0;
        if (rt > 0 && rt < 1.6) this.drawRocket(ctx, rx, c.t < 100 ? FLOOR_Y - 30 - (c.t - 50) * 6 : ry, rt > 1 ? Math.atan2(200, tx - rx) : -Math.PI / 2 + rt);
        if (c.t > 140) { this.explosion(ctx, tx, ty - 60, (c.t - 140) / 30); this.bigText(ctx, 'ANOMALY DETECTED', W / 2, 200); }
        break;
      }
      case 'zuck': {
        // legless plaza
        ctx.fillStyle = '#7ec8ff'; ctx.fillRect(0, 300, W, 120);
        ctx.fillStyle = '#b48ae0'; ctx.fillRect(0, 420, W, 300);
        ctx.fillStyle = 'rgba(255,255,255,.3)';
        for (let i = 0; i < 8; i++) ctx.fillRect(i * 170, 320, 90, 60);
        ctx.font = 'italic 30px Georgia'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
        ctx.fillText('"Wow. Cool."', W / 2, 380);
        // floating legless avatar of target
        const ay = ty - 140 + Math.sin(t * 3) * 8;
        ctx.fillStyle = target.cfg.outfit; ctx.fillRect(tx - 20, ay - 40, 40, 40);
        ctx.fillStyle = target.cfg.skin; ctx.beginPath(); ctx.arc(tx, ay - 60, 26, 0, Math.PI * 2); ctx.fill();
        ctx.font = '20px Bangers, Impact'; ctx.fillStyle = '#fff';
        ctx.fillText('(no legs rendered)', tx, ay + 30);
        if (c.t > 140) this.explosion(ctx, tx, ay - 40, (c.t - 140) / 30);
        break;
      }
      case 'bozos': {
        // drones drop boxes
        for (let i = 0; i < 5; i++) {
          const dx = 200 + i * 220 + Math.sin(t * 2 + i) * 20, dy = 100 + (i % 2) * 40;
          ctx.fillStyle = '#333'; ctx.fillRect(dx - 20, dy, 40, 12);
          ctx.strokeStyle = '#555'; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(dx - 24, dy); ctx.lineTo(dx - 40, dy - 12); ctx.moveTo(dx + 24, dy); ctx.lineTo(dx + 40, dy - 12); ctx.stroke();
          if (c.t > 70 + i * 14) { // box falls
            const bt = (c.t - 70 - i * 14) / 30;
            const by = Math.min(ty - 90, dy + bt * bt * 500);
            ctx.fillStyle = '#c98f3f'; ctx.fillRect(dx - 16, by, 32, 26);
          }
        }
        if (c.t > 150) { this.drawRocket(ctx, tx, ty - (c.t - 150) * 4 - 60, 0); this.explosion(ctx, tx, ty - 60, (c.t - 150) / 30); }
        break;
      }
      case 'altmode': {
        // giant brain descends + types
        const by = Math.min(200, (c.t - 40) * 4);
        if (c.t > 40) {
          ctx.fillStyle = '#ff9ec4';
          ctx.beginPath(); ctx.ellipse(W / 2, by, 90, 65, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#d06a9a'; ctx.lineWidth = 4;
          for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(W / 2 - 60 + i * 30, by + (i % 2) * 16 - 8, 16, 0.3, Math.PI - 0.3); ctx.stroke(); }
          const msg = "I'm sorry, as an AI I must destroy you.";
          ctx.font = '24px Courier New'; ctx.textAlign = 'center'; ctx.fillStyle = '#bfffe8';
          ctx.fillText(msg.slice(0, Math.floor((c.t - 60) / 3)), W / 2, by + 110);
        }
        if (c.t > 145) {
          ctx.strokeStyle = '#7dffe8'; ctx.lineWidth = 8;
          ctx.beginPath(); ctx.moveTo(W / 2, 200); ctx.lineTo(tx, ty - 100); ctx.stroke();
          this.explosion(ctx, tx, ty - 80, (c.t - 145) / 30);
        }
        break;
      }
      case 'tim': {
        // keynote
        const spot = ctx.createRadialGradient(tx, ty - 60, 20, tx, ty - 60, 300);
        spot.addColorStop(0, 'rgba(255,255,240,.5)'); spot.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = spot; ctx.fillRect(0, 0, W, H);
        ctx.font = '34px Bangers, Impact'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
        if (c.t > 40) ctx.fillText('One more thing…', W / 2, 160);
        if (c.t > 90) { // stand descends
          const sy = -200 + (c.t - 90) * 8;
          ctx.fillStyle = '#d5d9de';
          ctx.fillRect(tx - 14, sy, 28, Math.max(0, ty - 120 - sy));
          ctx.fillRect(tx - 90, sy, 180, 26);
          ctx.font = '28px Bangers, Impact'; ctx.fillStyle = '#ffe14d';
          ctx.fillText('$999 (stand sold separately)', W / 2, 620);
        }
        if (c.t > 150) this.explosion(ctx, tx, ty - 60, (c.t - 150) / 30);
        break;
      }
      case 'jensen': {
        // THE MORE YOU BUY, THE MORE YOU SAVE — a holy GPU descends, everyone bows
        if (c.t === 50) sfx.choir();
        if (c.t > 45) {
          // heavenly beam
          const bw = 130 + Math.sin(t * 3) * 12;
          const beam = ctx.createLinearGradient(0, 0, 0, 720);
          beam.addColorStop(0, 'rgba(255,255,225,.7)'); beam.addColorStop(1, 'rgba(255,255,225,0)');
          ctx.fillStyle = beam;
          ctx.beginPath(); ctx.moveTo(tx - bw / 2, 0); ctx.lineTo(tx + bw / 2, 0);
          ctx.lineTo(tx + bw * 1.7, 720); ctx.lineTo(tx - bw * 1.7, 720); ctx.fill();
        }
        if (c.t > 55 && c.t < 150) { // slow holy descent
          const prog = Math.min(1, (c.t - 55) / 90);
          const gy = -200 + prog * prog * (ty - 400 + 200);
          this.drawGPU(ctx, tx, gy, t);
          if (c.t > 70) this.bigText(ctx, 'EVERYONE BOWS TO THE GPU', W / 2, 640);
        }
        if (c.t >= 145) { // SLAM
          this.drawGPU(ctx, tx, ty - 95, t);
          this.explosion(ctx, tx, ty - 60, Math.min(1, (c.t - 145) / 25));
          this.bigText(ctx, 'THE MORE YOU BUY, THE MORE YOU SAVE', W / 2, 560);
          ctx.font = '30px Bangers, Impact'; ctx.textAlign = 'center';
          ctx.fillStyle = '#76b900'; ctx.strokeStyle = '#000'; ctx.lineWidth = 5;
          ctx.strokeText('NVDA +∞%', W / 2, 610); ctx.fillText('NVDA +∞%', W / 2, 610);
        }
        break;
      }
    }
    if (c.blocked && c.t > 150) this.stampText(ctx, 'BLOCKED!', W / 2, 400, 80, '#9cf');
  }

  drawScandalCine(ctx: CanvasRenderingContext2D, c: Cine, t: number) {
    const { target } = c;
    const tx = target.x, ty = target.y;
    // spinning newspaper 0-100
    if (c.t < 110) {
      const spin = c.t * 0.35, sc = Math.min(1, c.t / 18) * (1 + Math.sin(spin) * 0.06);
      ctx.save();
      ctx.translate(W / 2, 320); ctx.rotate(Math.sin(spin) * 0.18); ctx.scale(sc * Math.cos(spin * 0.5), sc);
      ctx.fillStyle = '#f2ecd8'; ctx.fillRect(-260, -170, 520, 340);
      ctx.strokeStyle = '#333'; ctx.lineWidth = 4; ctx.strokeRect(-260, -170, 520, 340);
      ctx.fillStyle = '#111'; ctx.textAlign = 'center';
      ctx.font = '30px Georgia'; ctx.fillText('THE SILICON GAZETTE', 0, -130);
      ctx.fillRect(-240, -112, 480, 3);
      ctx.font = 'bold 34px Georgia';
      const words = (c.headl ?? '').split(' ');
      let l1 = '', l2 = '';
      for (const w of words) { if ((l1 + ' ' + w).length < 30) l1 += ' ' + w; else l2 += ' ' + w; }
      ctx.fillText(l1.trim(), 0, -60); ctx.fillText(l2.trim(), 0, -20);
      ctx.font = '16px Georgia'; ctx.fillStyle = '#555';
      ctx.fillText('EXTRA! EXTRA! READ ALL ABOUT IT!', 0, 20);
      // portrait box
      ctx.fillStyle = '#ddd'; ctx.strokeStyle = '#333'; ctx.lineWidth = 2;
      ctx.fillRect(-60, 40, 120, 100); ctx.strokeRect(-60, 40, 120, 100);
      ctx.fillStyle = target.cfg.skin; ctx.beginPath(); ctx.arc(0, 90, 38, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = target.cfg.hair; ctx.beginPath(); ctx.ellipse(0, 70, 37, 20, 0, Math.PI, 0); ctx.fill();
      ctx.restore();
      if (c.t === 1 || c.t === 30 || c.t === 60) sfx.beep(500, 0.06);
    }
    // themed effect on target after 110
    if (c.t >= 110) {
      const et = c.t - 110;
      switch (target.cfg.scandal.effect) {
        case 'bird': { // giant bird swoops + pecks + checkmark falls
          const bx = W + 100 - et * 14;
          ctx.fillStyle = '#3d9bff';
          ctx.beginPath(); ctx.ellipse(Math.max(tx, bx), ty - 160, 60, 36, 0, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.moveTo(Math.max(tx, bx) - 50, ty - 170); ctx.lineTo(Math.max(tx, bx) - 100, ty - 190); ctx.lineTo(Math.max(tx, bx) - 60, ty - 150); ctx.fill();
          ctx.fillStyle = '#f5a623'; ctx.beginPath(); ctx.moveTo(Math.max(tx, bx) - 58, ty - 165); ctx.lineTo(Math.max(tx, bx) - 82, ty - 158); ctx.lineTo(Math.max(tx, bx) - 58, ty - 152); ctx.fill();
          if (et > 60) { // checkmark falls
            const cy = Math.min(ty - 140, -60 + (et - 60) * 9);
            ctx.fillStyle = '#3d9bff'; ctx.beginPath(); ctx.arc(tx, cy, 26, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = '#fff'; ctx.lineWidth = 6;
            ctx.beginPath(); ctx.moveTo(tx - 12, cy); ctx.lineTo(tx - 3, cy + 9); ctx.lineTo(tx + 13, cy - 9); ctx.stroke();
          }
          if (et === 60) sfx.bird();
          break;
        }
        case 'hearing': { // desk slams + gavels + water sip
          const dy = Math.min(ty - 60, -160 + et * 9);
          ctx.fillStyle = '#5a4228'; ctx.fillRect(tx - 110, dy, 220, 60);
          ctx.fillStyle = '#3a2818'; ctx.fillRect(tx - 110, dy + 50, 220, 14);
          ctx.fillStyle = '#e8c9a0'; ctx.beginPath(); ctx.arc(tx - 60, dy + 20, 14, 0, Math.PI * 2); ctx.arc(tx + 60, dy + 20, 14, 0, Math.PI * 2); ctx.fill();
          if (et % 20 < 3) sfx.gavel();
          ctx.font = '24px Bangers, Impact'; ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
          ctx.fillText('"Senator, we run ads."', W / 2, 620);
          break;
        }
        case 'rocket': { // suspicious rocket lands + UNIONS signs
          const ry = Math.min(ty - 80, -260 + et * 7);
          this.drawRocket(ctx, tx, ry, 0);
          for (let i = 0; i < 4; i++) {
            const sxp = tx - 240 + i * 120, sy2 = ty - 60 + Math.sin(t * 6 + i) * 8;
            ctx.strokeStyle = '#8a6a30'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(sxp, sy2); ctx.lineTo(sxp, sy2 - 50); ctx.stroke();
            ctx.fillStyle = '#fff'; ctx.fillRect(sxp - 34, sy2 - 80, 68, 34);
            ctx.fillStyle = '#c22'; ctx.font = '15px Bangers, Impact'; ctx.textAlign = 'center'; ctx.fillText('UNIONS!', sxp, sy2 - 58);
          }
          break;
        }
        case 'door': { // door slams in/out
          const phase = Math.floor(et / 30) % 2;
          const dx = phase ? tx : tx + 300 - (et % 30) * 20;
          ctx.fillStyle = '#6a4a2c'; ctx.fillRect(dx - 60, ty - 220, 120, 220);
          ctx.fillStyle = '#4a3018'; ctx.fillRect(dx - 60, ty - 220, 120, 14);
          ctx.fillStyle = '#ffd23d'; ctx.beginPath(); ctx.arc(dx + 40, ty - 110, 6, 0, Math.PI * 2); ctx.fill();
          const label = Math.floor(et / 30) % 2 ? 'HIRED!' : 'FIRED!';
          if (et % 30 === 0) sfx.stamp();
          ctx.font = '60px Bangers, Impact'; ctx.textAlign = 'center';
          ctx.fillStyle = phase ? '#6ee06e' : '#ff4040';
          ctx.strokeStyle = '#000'; ctx.lineWidth = 6;
          ctx.strokeText(label, W / 2, 200); ctx.fillText(label, W / 2, 200);
          break;
        }
        case 'dongles': { // tangled dongles drown him
          for (let i = 0; i < 7; i++) {
            const ang = i * 0.9 + t * 0.5, r = 40 + i * 8;
            const dx = tx + Math.cos(ang) * r, dy = ty - 80 + Math.sin(ang) * r * 0.5 + et * 1.5;
            ctx.strokeStyle = '#ddd'; ctx.lineWidth = 5;
            ctx.beginPath(); ctx.moveTo(dx, dy - 30); ctx.quadraticCurveTo(dx + 20, dy, dx, dy + 20); ctx.stroke();
            ctx.fillStyle = '#bbb'; ctx.fillRect(dx - 8, dy + 18, 16, 12);
          }
          ctx.font = '26px Bangers, Impact'; ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
          ctx.fillText('COURAGE.', W / 2, 620);
          break;
        }
        case 'melt': { // connector melts, fire
          const dy = Math.min(ty - 130, -140 + et * 6);
          ctx.fillStyle = '#333'; ctx.fillRect(tx - 30, dy, 60, 30);
          for (let i = 0; i < 12; i++) { ctx.fillStyle = '#888'; ctx.fillRect(tx - 24 + i * 4, dy + 6, 3, 8); }
          // flames
          for (let i = 0; i < 8; i++) {
            const fy = ty - 60 - Math.random() * 80, fx = tx - 40 + i * 10 + Math.sin(t * 10 + i) * 8;
            ctx.fillStyle = `rgba(255,${120 + Math.random() * 100 | 0},30,.8)`;
            ctx.beginPath(); ctx.arc(fx, fy, 10 + Math.random() * 10, 0, Math.PI * 2); ctx.fill();
          }
          ctx.font = '26px Bangers, Impact'; ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
          ctx.fillText('KNOWN ISSUE. UPDATE FIRMWARE.', W / 2, 620);
          break;
        }
      }
      this.stampText(ctx, 'SCANDAL!', W / 2, 120, 70, '#ff4040');
    }
  }

  drawGPU(ctx: CanvasRenderingContext2D, x: number, y: number, t: number) {
    ctx.save(); ctx.translate(x, y);
    // glow
    const g = ctx.createRadialGradient(0, 0, 20, 0, 0, 200);
    g.addColorStop(0, 'rgba(118,185,0,.5)'); g.addColorStop(1, 'rgba(118,185,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 200, 0, Math.PI * 2); ctx.fill();
    // card body
    ctx.fillStyle = '#101014'; ctx.strokeStyle = '#c8a020'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(-150, -60, 300, 120, 12); ctx.fill(); ctx.stroke();
    // gold edge + green accent
    ctx.fillStyle = '#c8a020'; ctx.fillRect(-150, -60, 300, 10);
    ctx.fillStyle = '#76b900'; ctx.fillRect(-150, 44, 300, 16);
    // three spinning fans
    for (let i = -1; i <= 1; i++) {
      const fx = i * 88;
      ctx.fillStyle = '#05050a'; ctx.beginPath(); ctx.arc(fx, -5, 36, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#333'; ctx.lineWidth = 3; ctx.stroke();
      ctx.strokeStyle = '#76b900'; ctx.lineWidth = 4;
      for (let b = 0; b < 4; b++) {
        const a = t * 9 + b * Math.PI / 2 + i;
        ctx.beginPath(); ctx.moveTo(fx, -5);
        ctx.lineTo(fx + Math.cos(a) * 30, -5 + Math.sin(a) * 30); ctx.stroke();
      }
    }
    ctx.font = '20px Bangers, Impact'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.fillText('RTX 9090 — $49,999', 0, 56);
    ctx.restore();
  }

  drawRocket(ctx: CanvasRenderingContext2D, x: number, y: number, rot: number) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.fillStyle = '#e8e8ee';
    ctx.beginPath(); ctx.moveTo(0, -90); ctx.quadraticCurveTo(16, -60, 14, 0); ctx.lineTo(-14, 0); ctx.quadraticCurveTo(-16, -60, 0, -90); ctx.fill();
    ctx.fillStyle = '#c33'; ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-26, 22); ctx.lineTo(-14, 18); ctx.fill();
    ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(26, 22); ctx.lineTo(14, 18); ctx.fill();
    ctx.fillStyle = '#ffb13d';
    ctx.beginPath(); ctx.moveTo(-8, 2); ctx.lineTo(0, 40 + Math.random() * 20); ctx.lineTo(8, 2); ctx.fill();
    ctx.restore();
  }

  explosion(ctx: CanvasRenderingContext2D, x: number, y: number, p: number) {
    const r = Math.min(1, p) * 160;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, '#fff'); g.addColorStop(0.4, '#ffb13d'); g.addColorStop(1, 'rgba(255,60,20,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  bigText(ctx: CanvasRenderingContext2D, s: string, x: number, y: number) {
    ctx.font = '40px Bangers, Impact'; ctx.textAlign = 'center';
    ctx.strokeStyle = '#000'; ctx.lineWidth = 6; ctx.strokeText(s, x, y);
    ctx.fillStyle = '#ffe14d'; ctx.fillText(s, x, y);
  }
}
