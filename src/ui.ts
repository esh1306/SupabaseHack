// DOM-overlay menus: title / fighter select / how-to-play. Cyberpunk broadcast style.
// The fight itself renders on the game canvas; this overlay is hidden during fights.
import { FIGHTERS, STAGES, type FighterCfg } from './data';
import { drawPortrait } from './characters';
import { fetchRankings } from './supabase';

export type GameMode = 'ai' | 'friend';
export interface FightReq { c1: number; c2: number; stage: number; diff: number; mode: 'cpu' | 'local'; game: GameMode }
type Ticker = { lines: string[]; push(s: string): void };

const DIFFS = ['EASY', 'NORMAL', 'HARD'];
const DIFF_SUB = ['HR APPROVED', 'MARKET RATE', 'HOSTILE TAKEOVER'];
const BASE = (import.meta as any).env?.BASE_URL ?? '/';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function faceSrcs(f: FighterCfg) {
  return [`${BASE}chars/${f.id}.png`, `${BASE}faces/${f.id}.png`];
}
function faceHTML(f: FighterCfg, cls = '') {
  const srcs = faceSrcs(f);
  return `<div class="face ${cls}" style="--acc:${f.accent}" data-face="${f.id}" data-alt="${srcs.slice(1).join('|')}"><img alt="${esc(f.name)}" src="${srcs[0]}"></div>`;
}

// Replace broken face <img>s with a canvas portrait (or initials if that fails too).
function hydrateFaces(root: HTMLElement) {
  root.querySelectorAll<HTMLImageElement>('.face img').forEach((img) => {
    const fail = () => {
      const holder = img.parentElement as HTMLElement;
      const f = FIGHTERS.find((x) => x.id === holder.dataset.face);
      if (!f) return;
      const c = document.createElement('canvas');
      c.width = 200; c.height = 200;
      try {
        const g = c.getContext('2d')!;
        const grd = g.createRadialGradient(100, 90, 10, 100, 100, 120);
        grd.addColorStop(0, f.accent); grd.addColorStop(1, '#000');
        g.fillStyle = grd; g.fillRect(0, 0, 200, 200);
        drawPortrait(g, f, 100, 108, 64, 0, false);
        img.replaceWith(c);
      } catch {
        const d = document.createElement('div');
        d.className = 'initials';
        d.textContent = f.name.split(' ').map((w) => w[0]).join('');
        img.replaceWith(d);
      }
    };
    const holder = img.parentElement as HTMLElement;
    const onErr = () => {
      const alts = (holder.dataset.alt ?? '').split('|').filter(Boolean);
      const next = alts.shift();
      holder.dataset.alt = alts.join('|');
      if (next) img.src = next; else { img.removeEventListener('error', onErr); fail(); }
    };
    img.addEventListener('error', onErr);
    img.addEventListener('load', () => holder.classList.add('photo'), { once: true });
    if (img.complete && img.naturalWidth === 0) onErr();
  });
}

// ---------- controls (mirrors padFromKeys in main.ts) ----------
const kc = (k: string, wide = false) => `<kbd class="${wide ? 'w' : ''}">${k}</kbd>`;
const alt = (a: string, b: string) => `${kc(a, a.length > 2)}<i class="or">/</i>${kc(b)}`;
const P1_KEYS: [string, string][] = [
  ['MOVE', `${kc('A')}${kc('D')}`], ['JUMP', kc('W')], ['CROUCH', kc('S')], ['BLOCK', `HOLD BACK <small>(+${kc('S')} = LOW)</small>`],
  ['PUNCH', kc('J')], ['KICK', kc('K')], ['GRAB', kc('I')], ['SUPER', kc('L')], ['SCANDAL', kc('U')],
];
const P2_KEYS: [string, string][] = [
  ['MOVE', `${kc('←')}${kc('→')}`], ['JUMP', kc('↑')], ['CROUCH', kc('↓')], ['BLOCK', `HOLD BACK <small>(+${kc('↓')} = LOW)</small>`],
  ['PUNCH', alt('NUM1', ',')], ['KICK', alt('NUM2', '.')], ['GRAB', alt('NUM3', '/')], ['SUPER', alt('NUM4', ';')], ['SCANDAL', alt('NUM5', "'")],
];
function keyCard(label: string, rows: [string, string][], cls: string) {
  return `<div class="kcard ${cls}"><div class="khead">${label}</div>${rows.map(([a, b]) => `<div class="krow"><span>${a}</span><div>${b}</div></div>`).join('')}</div>`;
}
export function controlsHTML(friend: boolean) {
  return `<div class="kcards">${keyCard('P1', P1_KEYS, 'p1')}${friend ? keyCard('P2', P2_KEYS, 'p2') : ''}</div>`;
}
const MOVES_HTML = `
  <div class="howcols">
    <div><h4>SPECIALS</h4>
      <div class="krow"><span>${kc('→')}+${kc('P')}</span><div>RUSH SPECIAL</div></div>
      <div class="krow"><span>${kc('→')}+${kc('K')}</span><div>POWER SPECIAL</div></div>
      <div class="krow"><span>${kc('↓')}+${kc('K')}</span><div>SWEEP (LOW, KNOCKDOWN)</div></div>
      <div class="krow"><span>${kc('↓')}+${kc('P')}</span><div>LOW JAB</div></div>
      <small class="note">→ = toward your opponent</small>
    </div>
    <div><h4>COMBOS</h4>
      <div class="krow"><span>${kc('P')}${kc('P')}${kc('P')}</span><div>LAUNCHER UPPERCUT</div></div>
      <div class="krow"><span>${kc('P')}${kc('P')}${kc('K')}</span><div>FINISHER</div></div>
      <div class="krow"><span>${kc('P')}${kc('K')}${kc('K')}</span><div>ROUNDHOUSE</div></div>
      <div class="krow"><span>${kc('K')}${kc('K')}</span><div>ROUNDHOUSE</div></div>
    </div>
  </div>
  <h4>TIPS</h4>
  <ul class="tips">
    <li><b>SUPER</b> needs a full meter (fills as you hit, get hit, and over time) — it's <b>blockable</b>.</li>
    <li><b>SCANDAL BOMB</b> unlocks once per match after a <b>3-hit combo</b> or a <b>grab</b>. It's <b>unblockable</b>.</li>
    <li><b>GRAB</b> is unblockable at close range. Whiff it and you jab air like a VC pitch.</li>
    <li>Hold <b>back</b> to block highs/mids, <b>back + down</b> to block sweeps.</li>
  </ul>`;

export class Menu {
  root: HTMLElement;
  ticker: Ticker;
  onFight: (r: FightReq) => void;
  screen = '';
  game: GameMode = 'ai';
  c1 = 0; c2 = FIGHTERS.length - 1; stage = 0; diff = 1;
  slot: 'p1' | 'p2' = 'p1';
  p2Chosen = false; p1Chosen = false;
  rankings: { name: string; wins: number }[] = [];
  arenaCode: string | null = null; qr: HTMLCanvasElement | null = null;
  modal = false;

  constructor(root: HTMLElement, ticker: Ticker, onFight: (r: FightReq) => void) {
    this.root = root; this.ticker = ticker; this.onFight = onFight;
    fetchRankings().then((r) => { this.rankings = r; if (this.screen === 'title' && !this.modal) this.title(); }).catch(() => {});
    root.addEventListener('mouseover', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('.nav');
      if (el && !el.classList.contains('disabled')) this.focus(el);
    });
    window.setInterval(() => {
      const c = root.querySelector('.clock');
      if (c) c.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }, 1000);
  }

  setArena(code: string | null, qr: HTMLCanvasElement | null) {
    this.arenaCode = code; this.qr = qr;
    if (this.screen === 'title' && !this.modal) this.title();
  }

  show() { this.root.classList.add('on'); }
  hide() { this.root.classList.remove('on'); }

  private frame(inner: string, cls: string) {
    this.modal = false;
    const lines = this.ticker.lines.length ? this.ticker.lines : ['Markets closed. Egos open.'];
    const text = lines.map((l) => `<span>${esc(l)}</span>`).join('<b>//</b>');
    const dur = Math.max(40, lines.join(' ').length * 0.09);
    this.root.innerHTML = `
      <div class="scr ${cls}">
        <div class="grid-bg"></div><div class="rain"></div>
        <div class="topbar">
          <div class="live"><i></i>LIVE</div>
          <div class="chan">SSN<small>// SILICON SMACKDOWN NETWORK</small></div>
          <div class="spacer"></div>
          <div class="mkt">NVDA <em class="up">▲ 420.69%</em> &nbsp; META <em class="dn">▼ LEGS</em> &nbsp; TSLA <em class="up">▲ VIBES</em></div>
          <div class="clock"></div>
        </div>
        <div class="body">${inner}</div>
        <div class="satire">// SATIRE. Parody of public personas. Not affiliated with, endorsed by, or legally survivable by anyone depicted. No billionaires were harmed — only their egos.</div>
        <div class="ticker"><div class="brk">BREAKING</div><div class="track"><div class="roll" style="animation-duration:${dur}s">${text}<b>//</b>${text}<b>//</b></div></div></div>
      </div>`;
    this.bind(this.root);
    const first = this.root.querySelector<HTMLElement>('.nav.autofocus') ?? this.root.querySelector<HTMLElement>('.nav:not(.disabled)');
    if (first) this.focus(first);
    this.show();
  }

  private bind(el: HTMLElement) {
    hydrateFaces(el);
    el.querySelectorAll<HTMLElement>('[data-act]').forEach((b) => {
      b.addEventListener('click', (e) => { e.stopPropagation(); if (!b.classList.contains('disabled')) this.act(b.dataset.act!, b); });
    });
  }

  private focus(el: HTMLElement) {
    const scope = this.modal ? this.root.querySelector('.modal')! : this.root;
    scope.querySelectorAll('.nav.focus').forEach((e) => e.classList.remove('focus'));
    el.classList.add('focus');
  }

  // ---------- screens ----------
  title() {
    this.screen = 'title';
    const faces = FIGHTERS.map((f, i) => `<div class="tface" style="--d:${i * 0.08}s">${faceHTML(f)}<span>${esc(f.name)}</span></div>`).join('');
    // legacy rows may carry old roster names: alias to current names, drop fighters no longer in the roster
    const alias: Record<string, string> = { 'ELON HUSK': 'SINKLON', 'SAM ALTMODE': 'SALTMAN', 'JENSEN LEATHERHUANG': 'JACKET JEN' };
    const agg = new Map<string, number>();
    for (const r of this.rankings) {
      const n = alias[r.name] ?? r.name;
      if (FIGHTERS.some((f) => f.name === n)) agg.set(n, (agg.get(n) ?? 0) + Number(r.wins || 0));
    }
    const rows = [...agg.entries()].map(([name, wins]) => ({ name, wins })).sort((a, b) => b.wins - a.wins);
    const ranks = rows.length
      ? rows.slice(0, 6).map((r, i) => `<li><b>${i + 1}</b><span>${esc(r.name)}</span><em>${r.wins} W</em></li>`).join('')
      : `<li class="empty">Rankings offline. Like the metaverse.</li>`;
    const crowd = this.arenaCode && this.qr ? `<div class="crowdbox"><div class="qrslot"></div><div><b>CROWD MODE</b><br>SCAN TO THROW TOMATOES<br><span>ARENA ${esc(this.arenaCode)}</span></div></div>` : '';
    this.frame(`
      <div class="title-wrap">
        <div class="title-main">
          <div class="kicker"><span>EXCLUSIVE</span> TONIGHT ON PRIME TIME — SPONSORED BY NOBODY'S LAWYERS</div>
          <h1 class="logo glitch" data-text="SILICON SMACKDOWN"><span class="l1">SILICON</span><span class="l2">SMACKDOWN</span></h1>
          <h2 class="tag">// THE GREAT TRILLION-DOLLAR BRAWL //</h2>
          <div class="tfaces">${faces}</div>
          <div class="modes">
            <button class="mbtn nav autofocus ai" data-act="ai"><b>VS AI</b><small>1 PLAYER · EASY / NORMAL / HARD</small></button>
            <button class="mbtn nav friend" data-act="friend"><b>PLAY WITH A FRIEND</b><small>SAME KEYBOARD · ONLINE COMING SOON</small></button>
          </div>
          <button class="howbtn nav" data-act="how">? HOW TO PLAY</button>
        </div>
        <aside class="side">
          <div class="panel">
            <h3>BILLIONAIRE POWER RANKINGS</h3>
            <ol class="ranks">${ranks}</ol>
          </div>
          ${crowd}
        </aside>
      </div>`, 'title');
    const slot = this.root.querySelector('.qrslot');
    if (slot && this.qr) slot.appendChild(this.qr);
  }

  private howTo() {
    this.modal = true;
    const m = document.createElement('div');
    m.className = 'modal-bg';
    m.innerHTML = `<div class="modal">
      <h2>HOW TO PLAY</h2>
      ${controlsHTML(true)}
      ${MOVES_HTML}
      <button class="fight nav focus" data-act="closehow">GOT IT</button></div>`;
    m.addEventListener('click', (e) => { if (e.target === m) this.closeHow(); });
    this.root.querySelector('.scr')!.appendChild(m);
    this.bind(m);
  }
  private closeHow() {
    this.root.querySelector('.modal-bg')?.remove();
    this.modal = false;
    const b = this.root.querySelector<HTMLElement>('.howbtn');
    if (b) this.focus(b);
  }

  select(game: GameMode) {
    this.screen = 'select';
    this.game = game;
    this.slot = 'p1'; this.p1Chosen = false; this.p2Chosen = game === 'ai';
    if (this.c2 === this.c1) this.c2 = (this.c1 + 1) % FIGHTERS.length;
    this.renderSelect();
  }

  private renderSelect() {
    const g = this.game;
    const tiles = FIGHTERS.map((f, i) => {
      const tags = [i === this.c1 ? '<em class="t1">P1</em>' : '', i === this.c2 ? `<em class="t2">${g === 'friend' ? 'P2' : 'CPU'}</em>` : ''].join('');
      const cls = [i === this.c1 ? 's1' : '', i === this.c2 ? 's2' : ''].join(' ');
      return `<button class="tile nav ${cls}" data-act="pick" data-i="${i}" style="--acc:${f.accent}">
        ${faceHTML(f)}<div class="tname">${esc(f.name)}</div><div class="tteam">${esc(f.title)}</div>${tags}</button>`;
    }).join('');
    const card = (i: number, label: string, side: string, active: boolean) => {
      const f = FIGHTERS[i];
      return `<div class="card ${side} ${active ? 'active' : ''} nav" data-act="slot" data-slot="${side}" style="--acc:${f.accent}">
        <div class="clabel">${label}</div>${faceHTML(f, 'full')}
        <div class="cname">${esc(f.name)}</div><div class="cteam">${esc(f.title)}</div>
        <div class="csuper"><b>SUPER:</b> ${esc(f.superName)}</div>
        <div class="cquote">“${esc(f.introLine)}”</div></div>`;
    };
    const stageChips = `<div class="chips"><label>ARENA</label>${STAGES.map((s, i) => `<button class="chip nav ${i === this.stage ? 'on' : ''}" data-act="stage" data-i="${i}">${esc(s.name)}</button>`).join('')}</div>`;
    const diffChips = g === 'ai' ? `<div class="chips"><label>AI</label>${DIFFS.map((d, i) => `<button class="chip nav d${i} ${i === this.diff ? 'on' : ''}" data-act="diff" data-i="${i}">${d}<small>${DIFF_SUB[i]}</small></button>`).join('')}</div>` : '';
    const heading = g === 'friend' ? 'PLAY WITH A FRIEND' : 'VS AI';
    const hint = this.slot === 'p1' ? 'NOW PICKING: PLAYER 1' : `NOW PICKING: ${g === 'friend' ? 'PLAYER 2' : 'AI OPPONENT'}`;
    this.frame(`
      <div class="sel-wrap">
        <div class="sel-head"><button class="back nav" data-act="back">◀ BACK</button><h2>${heading} <span>// CHOOSE YOUR BILLIONAIRE</span></h2><div class="hint">${hint}</div></div>
        <div class="sel-main">
          ${card(this.c1, 'PLAYER 1', 'p1', this.slot === 'p1')}
          <div class="grid">${tiles}</div>
          ${card(this.c2, g === 'friend' ? 'PLAYER 2' : 'AI', 'p2', this.slot === 'p2')}
        </div>
        <div class="sel-foot">
          <div class="chipcol">${stageChips}${diffChips}</div>
          <div class="ctrls ${g}">${controlsHTML(g === 'friend')}</div>
          <button class="fight nav" data-act="fight">FIGHT!</button>
        </div>
      </div>`, 'select');
    const cur = this.root.querySelector<HTMLElement>(`.tile[data-i="${this.slot === 'p1' ? this.c1 : this.c2}"]`);
    if (this.p1Chosen && this.p2Chosen) this.focus(this.root.querySelector<HTMLElement>('.fight')!);
    else if (cur) this.focus(cur);
  }

  /** Short pre-fight controls reminder (friend mode). Auto-hides. */
  showReminder(c1: FighterCfg, c2: FighterCfg) {
    document.getElementById('reminder')?.remove();
    const d = document.createElement('div');
    d.id = 'reminder';
    d.innerHTML = `<div class="rem-in">
      <div class="rem-vs"><span class="n1">${esc(c1.name)}</span><b>VS</b><span class="n2">${esc(c2.name)}</span></div>
      ${controlsHTML(true)}</div>`;
    document.body.appendChild(d);
    setTimeout(() => d.classList.add('out'), 2500);
    setTimeout(() => d.remove(), 3000);
  }
  hideReminder() { document.getElementById('reminder')?.remove(); }

  // ---------- actions ----------
  private act(a: string, el: HTMLElement) {
    const i = Number(el.dataset.i ?? 0);
    switch (a) {
      case 'ai': case 'friend': return this.select(a);
      case 'how': return this.howTo();
      case 'closehow': return this.closeHow();
      case 'back': return this.title();
      case 'slot': this.slot = el.dataset.slot === 'p2' ? 'p2' : 'p1'; return this.renderSelect();
      case 'pick':
        if (this.slot === 'p1') {
          this.c1 = i; this.p1Chosen = true;
          if (!this.p2Chosen) this.slot = 'p2';
        } else {
          this.c2 = i; this.p2Chosen = true;
        }
        return this.renderSelect();
      case 'stage': this.stage = i; return this.renderSelect();
      case 'diff': this.diff = i; return this.renderSelect();
      case 'fight':
        this.onFight({ c1: this.c1, c2: this.c2, stage: this.stage, diff: this.diff, mode: this.game === 'friend' ? 'local' : 'cpu', game: this.game });
        return;
    }
  }

  /** Keyboard navigation. Returns true if handled. */
  key(code: string): boolean {
    if (!this.root.classList.contains('on')) return false;
    if (this.modal) {
      if (['Enter', 'Space', 'Escape', 'Backspace', 'KeyJ'].includes(code)) { this.closeHow(); return true; }
      return true;
    }
    const dirs: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
      ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
    };
    const cur = this.root.querySelector<HTMLElement>('.nav.focus');
    if (dirs[code]) {
      const [dx, dy] = dirs[code];
      const all = [...this.root.querySelectorAll<HTMLElement>('.nav:not(.disabled)')].filter((e) => e !== cur && !e.classList.contains('card'));
      if (!cur) { if (all[0]) this.focus(all[0]); return true; }
      const r = cur.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      let best: HTMLElement | null = null, bd = Infinity;
      for (const e of all) {
        const q = e.getBoundingClientRect();
        const ddx = q.left + q.width / 2 - cx, ddy = q.top + q.height / 2 - cy;
        const along = dx ? ddx * dx : ddy * dy;
        if (along <= 4) continue;
        const d = along + (dx ? Math.abs(ddy) : Math.abs(ddx)) * 2.5;
        if (d < bd) { bd = d; best = e; }
      }
      if (best) this.focus(best);
      return true;
    }
    if (code === 'Enter' || code === 'Space' || code === 'KeyJ') { cur?.click(); return true; }
    if (code === 'Backspace' || code === 'Escape') {
      if (this.screen === 'select' && this.slot === 'p2' && !this.p2Chosen) { this.slot = 'p1'; this.p1Chosen = false; this.renderSelect(); }
      else if (this.screen !== 'title') this.title();
      return true;
    }
    if (this.screen === 'select') {
      if (code === 'Tab') { this.stage = (this.stage + 1) % STAGES.length; this.renderSelect(); return true; }
      if (this.game === 'ai' && (code === 'Digit1' || code === 'Digit2' || code === 'Digit3')) { this.diff = Number(code.slice(-1)) - 1; this.renderSelect(); return true; }
    }
    return false;
  }
}
