// Mobile crowd page (?crowd=CODE). DOM-based, broadcast-TV style.
import { joinCrowd, logCrowdVote, supabase, type CrowdEvent, type CrowdEventType } from './supabase';
import { FIGHTERS } from './data';

const LEAK_COOLDOWN = 10_000;
const TAP_GAP = 160; // ms (~6 taps/sec max per phone)

const NICK_PRE = ['Anonymous VC', 'Series A Simp', 'Disrupted Intern', 'Angel Investor', 'Crypto Bro', 'Burned-Out PM', 'Unpaid Board Seat', 'Laid-Off Engineer', 'Thought Leader', 'Growth Hacker', 'Stealth Founder', '10x Dev'];
const RANKS: [number, string][] = [
  [0, 'LURKER'], [10, 'RETAIL INVESTOR'], [30, 'ANGEL'], [60, 'SEED ROUND'], [100, 'SERIES A'],
  [175, 'SERIES B'], [275, 'UNICORN'], [400, 'DECACORN'], [600, 'IPO'], [900, 'TOO BIG TO FAIL'],
];
const BTNS: { type: CrowdEventType; label: string; emoji: string; sub: string; cls: string }[] = [
  { type: 'cheer', label: 'CHEER', emoji: '📣', sub: 'HYPE YOUR FIGHTER', cls: 'b-cheer' },
  { type: 'tomato', label: 'THROW', emoji: '🍅', sub: 'AT THE OTHER GUY', cls: 'b-tomato' },
  { type: 'short', label: 'SHORT THE STOCK', emoji: '📉', sub: 'TANK THEIR VALUATION', cls: 'b-short' },
  { type: 'leak', label: 'LEAK A SCANDAL', emoji: '📰', sub: '10s COOLDOWN', cls: 'b-leak' },
];
const VERB: Record<CrowdEventType, string> = { cheer: 'cheered for', tomato: 'threw a 🍅 for', short: 'shorted the rival of', leak: 'LEAKED A SCANDAL for' };

const CSS = `
#crowd.ss{display:block;padding:0;background:#07040f;font-family:'Bebas Neue',Impact,sans-serif;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;overscroll-behavior:none}
#crowd.ss *{box-sizing:border-box}
.ss-bg{position:fixed;inset:0;z-index:-1;background:
 radial-gradient(120% 60% at 0% 0%,color-mix(in srgb,var(--c1,#e33229) 22%,transparent),transparent 60%),
 radial-gradient(120% 60% at 100% 0%,color-mix(in srgb,var(--c2,#3b7bd4) 22%,transparent),transparent 60%),
 repeating-linear-gradient(0deg,rgba(255,255,255,.025) 0 2px,transparent 2px 4px),#07040f}
.ss-wrap{max-width:480px;margin:0 auto;padding:max(10px,env(safe-area-inset-top)) 12px max(16px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:10px;min-height:100%}
.ss-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ss-live{display:flex;align-items:center;gap:6px;background:#e01b24;color:#fff;padding:3px 10px 1px;border-radius:4px;font-size:18px;letter-spacing:2px;box-shadow:0 0 18px #e01b2488}
.ss-live i{width:9px;height:9px;border-radius:50%;background:#fff;animation:ssPulse 1s infinite}
.ss-live.off{background:#555;box-shadow:none}.ss-live.off i{animation:none;opacity:.5}
@keyframes ssPulse{50%{opacity:.2;transform:scale(.6)}}
.ss-code{font-size:18px;letter-spacing:2px;color:#ffe14d;opacity:.9}
.ss-phones{font-size:16px;color:#9fe;letter-spacing:1px;text-align:right}
.ss-title{font-family:'Bangers',Impact;font-size:40px;line-height:.9;text-align:center;margin:2px 0 0;color:#ffe14d;letter-spacing:2px;
 text-shadow:3px 3px 0 #e01b24,6px 6px 0 #000;transform:skew(-6deg)}
.ss-tag{text-align:center;color:#fff;opacity:.7;font-size:15px;letter-spacing:3px;margin-top:-4px}
.ss-match{display:grid;grid-template-columns:1fr auto 1fr;align-items:stretch;gap:6px}
.ss-f{position:relative;border-radius:12px;padding:10px 10px 12px;background:linear-gradient(180deg,rgba(255,255,255,.1),rgba(255,255,255,.03));border:3px solid rgba(255,255,255,.15);cursor:pointer;overflow:hidden;transition:transform .15s,border-color .15s,box-shadow .15s}
.ss-f::before{content:'';position:absolute;inset:0;background:var(--acc);opacity:.18}
.ss-f.sel{border-color:var(--acc);box-shadow:0 0 0 2px #fff inset,0 0 26px var(--acc);transform:scale(1.03)}
.ss-f.sel::after{content:'YOUR PICK';position:absolute;top:0;right:0;background:var(--acc);color:#fff;font-size:12px;letter-spacing:1px;padding:2px 6px 0;border-bottom-left-radius:8px}
.ss-f.r{text-align:right}.ss-f.r.sel::after{right:auto;left:0;border-radius:0 0 8px 0}
.ss-f .p{position:relative;font-size:13px;letter-spacing:2px;opacity:.8}
.ss-f .n{position:relative;font-family:'Bangers',Impact;font-size:24px;line-height:1;color:#fff;text-shadow:2px 2px 0 #000;min-height:48px;display:flex;align-items:flex-end}
.ss-f.r .n{justify-content:flex-end}
.ss-hp{position:relative;height:14px;margin-top:8px;background:#200;border:2px solid #000;border-radius:3px;overflow:hidden}
.ss-hp b{position:absolute;inset:0;background:#fff;transform-origin:left;transition:transform .6s ease-out}
.ss-hp i{position:absolute;inset:0;background:linear-gradient(90deg,#ff2d2d,#ffb02d 40%,#ffe14d);transform-origin:left;transition:transform .12s}
.ss-f.r .ss-hp b,.ss-f.r .ss-hp i{transform-origin:right}
.ss-hpn{position:relative;font-size:14px;margin-top:2px;opacity:.85}
.ss-vs{align-self:center;font-family:'Bangers',Impact;font-size:34px;color:#ffe14d;text-shadow:2px 2px 0 #e01b24,4px 4px 0 #000;transform:rotate(-8deg)}
.ss-hint{text-align:center;font-size:15px;letter-spacing:2px;color:#ffe14d;opacity:.85}
.ss-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.ss-b{position:relative;border:none;border-radius:16px;padding:14px 8px 12px;min-height:118px;color:#fff;cursor:pointer;overflow:hidden;font-family:'Bangers',Impact;
 box-shadow:0 6px 0 rgba(0,0,0,.55),inset 0 2px 0 rgba(255,255,255,.35);transition:transform .06s,box-shadow .06s;touch-action:manipulation}
.ss-b .e{display:block;font-size:44px;line-height:1;filter:drop-shadow(2px 3px 0 rgba(0,0,0,.4))}
.ss-b .l{display:block;font-size:24px;line-height:1;margin-top:6px;letter-spacing:1px;text-shadow:2px 2px 0 rgba(0,0,0,.45)}
.ss-b .s{display:block;font-family:'Bebas Neue',Impact;font-size:13px;letter-spacing:1.5px;opacity:.85;margin-top:2px}
.ss-b.down{transform:translateY(5px) scale(.97);box-shadow:0 1px 0 rgba(0,0,0,.55),inset 0 2px 0 rgba(255,255,255,.35)}
.ss-b.pop .e{animation:ssPop .25s}
@keyframes ssPop{40%{transform:scale(1.4) rotate(-12deg)}}
.b-cheer{background:linear-gradient(160deg,#ff4d4d,#b3121b)}
.b-tomato{background:linear-gradient(160deg,#ff9a2e,#c4410f)}
.b-short{background:linear-gradient(160deg,#4d8bff,#1b3fb3)}
.b-leak{grid-column:1/-1;min-height:96px;background:repeating-linear-gradient(-45deg,#ffe14d 0 18px,#f5c400 18px 36px);color:#111}
.b-leak .l{text-shadow:none;font-size:30px}.b-leak .e{font-size:38px;display:inline-block;vertical-align:middle;margin-right:8px}.b-leak .l{display:inline-block;vertical-align:middle}
.b-leak .cd{position:absolute;inset:0;background:rgba(0,0,0,.72);color:#ffe14d;display:none;align-items:center;justify-content:center;font-size:30px;letter-spacing:2px}
.b-leak .cd u{position:absolute;left:0;bottom:0;height:6px;background:#ffe14d;text-decoration:none}
.b-leak.cool .cd{display:flex}
.ss-me{display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(0,0,0,.45);border:2px solid rgba(255,255,255,.12);border-radius:12px;padding:8px 12px}
.ss-nick{font-size:18px;color:#fff;letter-spacing:1px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ss-nick small{display:block;font-size:12px;opacity:.6;letter-spacing:2px}
.ss-count{text-align:right;flex:none}
.ss-count .k{font-family:'Bangers',Impact;font-size:34px;line-height:1;color:#ffe14d;display:inline-block}
.ss-count .k.bump{animation:ssBump .18s}
@keyframes ssBump{50%{transform:scale(1.3)}}
.ss-count .rk{font-size:13px;letter-spacing:2px;color:#9fe}
.ss-feed{height:66px;overflow:hidden;font-size:15px;letter-spacing:.5px;color:#ddd;display:flex;flex-direction:column-reverse;mask-image:linear-gradient(0deg,#000 50%,transparent)}
.ss-feed div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;animation:ssIn .25s}
.ss-feed b{color:#ffe14d;font-weight:normal}
@keyframes ssIn{from{transform:translateX(-20px);opacity:0}}
.ss-ticker{position:relative;overflow:hidden;background:#ffe14d;color:#000;font-size:17px;letter-spacing:1px;border-radius:4px;white-space:nowrap;height:24px;line-height:26px}
.ss-ticker span{position:absolute;left:0;padding-left:100%;animation:ssTick 22s linear infinite}
.ss-ticker::before{content:'BREAKING';position:absolute;left:0;top:0;bottom:0;z-index:1;background:#e01b24;color:#fff;padding:0 8px}
@keyframes ssTick{to{transform:translateX(-100%)}}
.ss-fly{position:fixed;pointer-events:none;font-size:38px;z-index:50;animation:ssFly .9s ease-out forwards}
@keyframes ssFly{to{transform:translate(var(--dx),-220px) rotate(var(--r)) scale(1.4);opacity:0}}
.ss-flash{position:fixed;inset:0;pointer-events:none;z-index:40;background:#fff;opacity:0}
.ss-flash.go{animation:ssFlash .35s}
@keyframes ssFlash{0%{opacity:.5}100%{opacity:0}}
.ss-banner{text-align:center;font-size:14px;letter-spacing:1px;padding:6px;border-radius:8px;background:rgba(255,80,80,.18);color:#fbb}
.ss-ko{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;flex-direction:column;background:rgba(0,0,0,.8);font-family:'Bangers',Impact;color:#ffe14d;text-align:center}
.ss-ko.on{display:flex}.ss-ko h2{font-size:84px;margin:0;text-shadow:4px 4px 0 #e01b24}.ss-ko p{font-size:26px;color:#fff;margin:6px 16px}
`;

function esc(s: string) { return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }

export function mountCrowd(code: string) {
  const root = document.getElementById('crowd')!;
  document.getElementById('app')!.style.display = 'none';
  root.classList.add('on', 'ss');
  if (!document.getElementById('ss-style')) {
    const st = document.createElement('style'); st.id = 'ss-style'; st.textContent = CSS; document.head.appendChild(st);
  }

  const LS = 'ss-crowd-nick';
  let nick = localStorage.getItem(LS) || `${NICK_PRE[Math.floor(Math.random() * NICK_PRE.length)]} #${Math.floor(Math.random() * 99) + 1}`;
  let side: 1 | 2 = (Number(localStorage.getItem('ss-crowd-side')) as 1 | 2) || 1;
  let taps = 0;
  let last = 0;
  let leakReadyAt = 0;
  let conn: Awaited<ReturnType<typeof joinCrowd>> = null;
  let st = { p1: '', p2: '', hp1: 100, hp2: 100 };
  let koShown = false;

  root.innerHTML = `
    <div class="ss-bg"></div><div class="ss-flash"></div>
    <div class="ss-ko"><h2>K.O.!</h2><p id="ss-kotxt"></p></div>
    <div class="ss-wrap">
      <div class="ss-top">
        <div class="ss-live off" id="ss-live"><i></i><span>LIVE</span></div>
        <div class="ss-code">ARENA ${esc(code)}</div>
        <div class="ss-phones" id="ss-phones">📱 —</div>
      </div>
      <div class="ss-title">SILICON SMACKDOWN</div>
      <div class="ss-tag">YOU ARE THE CROWD</div>
      <div class="ss-ticker"><span id="ss-tick">MARKETS IN TURMOIL AS BILLIONAIRES SETTLE DIFFERENCES WITH FISTS • ANALYSTS: "WE HAVE NO IDEA" • YOUR PHONE IS NOW A WEAPON</span></div>
      <div class="ss-match">
        <div class="ss-f" id="ss-f1"><div class="p">P1</div><div class="n" id="ss-n1">WAITING…</div><div class="ss-hp"><b id="ss-d1"></b><i id="ss-h1"></i></div><div class="ss-hpn" id="ss-v1">100 HP</div></div>
        <div class="ss-vs">VS</div>
        <div class="ss-f r" id="ss-f2"><div class="p">P2</div><div class="n" id="ss-n2">WAITING…</div><div class="ss-hp"><b id="ss-d2"></b><i id="ss-h2"></i></div><div class="ss-hpn" id="ss-v2">100 HP</div></div>
      </div>
      <div class="ss-hint" id="ss-hint">👆 TAP A FIGHTER TO BACK THEM — THEN MASH</div>
      <div class="ss-grid">
        ${BTNS.map((b) => `<button class="ss-b ${b.cls}" data-t="${b.type}"><span class="e">${b.emoji}</span><span class="l">${b.label}</span>${b.type === 'leak' ? '<span class="s">' + b.sub + '</span><div class="cd"><span id="ss-cdt">10</span><u id="ss-cdb"></u></div>' : `<span class="s">${b.sub}</span>`}</button>`).join('')}
      </div>
      <div class="ss-me">
        <div class="ss-nick" id="ss-nick"><small>YOUR HANDLE ✏️ TAP TO EDIT</small><span id="ss-nickt"></span></div>
        <div class="ss-count"><span class="k" id="ss-k">0</span><div class="rk" id="ss-rk">LURKER</div></div>
      </div>
      <div class="ss-feed" id="ss-feed"></div>
      <div id="ss-banner"></div>
    </div>`;

  const $ = (id: string) => document.getElementById(id)!;
  const fighter = (id: string) => FIGHTERS.find((f) => f.id === id);
  const nm = (id: string) => fighter(id)?.name ?? (id ? id.toUpperCase() : 'WAITING…');
  const acc = (id: string, d: string) => fighter(id)?.accent ?? d;
  const sideName = (s: 1 | 2) => nm(s === 1 ? st.p1 : st.p2) || `P${s}`;

  const setNick = (n: string) => { nick = n.slice(0, 28) || nick; localStorage.setItem(LS, nick); $('ss-nickt').textContent = nick; conn?.setNick(nick); };
  setNick(nick);
  $('ss-nick').onclick = () => { const n = prompt('Your crowd handle (shown on the big screen):', nick); if (n && n.trim()) setNick(n.trim()); };

  const pick = (s: 1 | 2) => {
    side = s; localStorage.setItem('ss-crowd-side', String(s));
    $('ss-f1').classList.toggle('sel', s === 1);
    $('ss-f2').classList.toggle('sel', s === 2);
    $('ss-hint').textContent = `BACKING ${sideName(s)} — MASH!`;
    navigator.vibrate?.(15);
  };
  $('ss-f1').onclick = () => pick(1);
  $('ss-f2').onclick = () => pick(2);

  const renderState = () => {
    $('ss-n1').textContent = nm(st.p1); $('ss-n2').textContent = nm(st.p2);
    const c1 = acc(st.p1, '#e33229'), c2 = acc(st.p2, '#3b7bd4');
    $('ss-f1').style.setProperty('--acc', c1); $('ss-f2').style.setProperty('--acc', c2);
    root.style.setProperty('--c1', c1); root.style.setProperty('--c2', c2);
    const h1 = Math.max(0, Math.min(100, st.hp1)) / 100, h2 = Math.max(0, Math.min(100, st.hp2)) / 100;
    $('ss-h1').style.transform = `scaleX(${h1})`; $('ss-h2').style.transform = `scaleX(${h2})`;
    $('ss-d1').style.transform = `scaleX(${h1})`; $('ss-d2').style.transform = `scaleX(${h2})`;
    $('ss-v1').textContent = `${Math.ceil(st.hp1)} HP`; $('ss-v2').textContent = `${Math.ceil(st.hp2)} HP`;
    if (side) $('ss-hint').textContent = st.p1 ? `BACKING ${sideName(side)} — MASH!` : $('ss-hint').textContent;
    const ko = st.p1 && (st.hp1 <= 0 || st.hp2 <= 0);
    if (ko && !koShown) {
      koShown = true;
      const winner: 1 | 2 = st.hp1 > 0 ? 1 : 2;
      $('ss-kotxt').textContent = winner === side ? `${sideName(winner)} WINS! YOUR PORTFOLIO IS UP 420%` : `${sideName(winner)} WINS. YOUR FIGHTER GOT DELISTED.`;
      document.querySelector('.ss-ko')!.classList.add('on');
      navigator.vibrate?.([80, 40, 80, 40, 200]);
      setTimeout(() => document.querySelector('.ss-ko')!.classList.remove('on'), 3500);
    } else if (!ko && st.hp1 >= 99 && st.hp2 >= 99) koShown = false;
  };
  renderState();
  pick(side);

  const feed = (html: string) => {
    const f = $('ss-feed'); const d = document.createElement('div'); d.innerHTML = html; f.prepend(d);
    while (f.children.length > 5) f.lastElementChild!.remove();
  };
  const fly = (emoji: string, x: number, y: number) => {
    for (let i = 0; i < 3; i++) {
      const s = document.createElement('div'); s.className = 'ss-fly'; s.textContent = emoji;
      s.style.left = `${x - 19 + (Math.random() - .5) * 30}px`; s.style.top = `${y - 30}px`;
      s.style.setProperty('--dx', `${(Math.random() - .5) * 160}px`); s.style.setProperty('--r', `${(Math.random() - .5) * 90}deg`);
      s.style.animationDelay = `${i * 50}ms`;
      document.body.appendChild(s); setTimeout(() => s.remove(), 1100);
    }
  };
  const rank = () => { let r = RANKS[0][1]; for (const [n, t] of RANKS) if (taps >= n) r = t; return r; };

  const fire = (type: CrowdEventType, btn: HTMLElement, x: number, y: number) => {
    const now = performance.now();
    if (type === 'leak') {
      if (Date.now() < leakReadyAt) { navigator.vibrate?.(8); return; }
      leakReadyAt = Date.now() + LEAK_COOLDOWN;
      btn.classList.add('cool');
      const fl = document.querySelector('.ss-flash')!; fl.classList.remove('go'); void (fl as HTMLElement).offsetWidth; fl.classList.add('go');
      navigator.vibrate?.([40, 30, 40, 30, 120]);
      logCrowdVote({ arena: code, side, kind: 'leak' });
      feed(`📰 <b>YOU</b> leaked dirt on ${esc(sideName(side === 1 ? 2 : 1))}!`);
    } else {
      if (now - last < TAP_GAP) return;
      navigator.vibrate?.(type === 'tomato' ? 25 : type === 'short' ? [10, 20, 10] : 12);
    }
    last = now;
    const e: CrowdEvent = { type, side, name: nick };
    conn?.send(e);
    taps++;
    const k = $('ss-k'); k.textContent = String(taps); k.classList.remove('bump'); void k.offsetWidth; k.classList.add('bump');
    $('ss-rk').textContent = rank();
    btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop');
    fly(BTNS.find((b) => b.type === type)!.emoji, x, y);
  };

  root.querySelectorAll<HTMLButtonElement>('.ss-b').forEach((btn) => {
    const type = btn.dataset.t as CrowdEventType;
    btn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      btn.classList.add('down');
      fire(type, btn, ev.clientX, ev.clientY);
    });
    const up = () => btn.classList.remove('down');
    btn.addEventListener('pointerup', up); btn.addEventListener('pointerleave', up); btn.addEventListener('pointercancel', up);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });

  // leak cooldown UI
  setInterval(() => {
    const btn = root.querySelector<HTMLElement>('.b-leak')!;
    const left = leakReadyAt - Date.now();
    if (left <= 0) { if (btn.classList.contains('cool')) { btn.classList.remove('cool'); navigator.vibrate?.(30); } return; }
    $('ss-cdt').textContent = `RELOADING ${Math.ceil(left / 1000)}s`;
    $('ss-cdb').style.width = `${100 - (left / LEAK_COOLDOWN) * 100}%`;
  }, 100);

  const banner = (t: string) => { $('ss-banner').innerHTML = t ? `<div class="ss-banner">${t}</div>` : ''; };
  const setLive = (on: boolean) => $('ss-live').classList.toggle('off', !on);

  if (!supabase) {
    banner('OFFLINE DEMO — the arena isn’t connected (no Supabase key). Taps stay on your phone.');
    $('ss-phones').textContent = '📱 OFFLINE';
    return;
  }
  banner('CONNECTING TO THE ARENA…');
  const connect = () => joinCrowd(code, {
    onState: (s) => { st = { p1: s.p1, p2: s.p2, hp1: s.hp1, hp2: s.hp2 }; renderState(); },
    onPresence: (n) => { const p = Math.max(0, n - 1); $('ss-phones').textContent = `📱 ${p} PHONE${p === 1 ? '' : 'S'}`; },
    onCrowd: (e) => {
      if (Math.random() > (e.type === 'leak' ? 1 : 0.35)) return; // keep the feed readable
      const emoji = BTNS.find((b) => b.type === e.type)?.emoji ?? '✨';
      feed(`${emoji} <b>${esc(e.name ?? 'Anon')}</b> ${VERB[e.type] ?? 'did something for'} ${esc(sideName(e.side))}`);
    },
    onStatus: (s) => { if (s === 'SUBSCRIBED') setLive(true); else if (s === 'CLOSED' || s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') setLive(false); },
  }, nick).then((r) => {
    if (r) { conn = r; setLive(true); banner(''); feed(`🎤 <b>${esc(nick)}</b> entered the arena`); }
    else { banner('COULDN’T REACH THE ARENA — retrying…'); setTimeout(connect, 3000); }
  });
  connect();
}
