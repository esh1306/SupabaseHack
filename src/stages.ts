// Procedural parallax stage backgrounds.
import type { StageCfg } from './data';

export const FLOOR_Y = 600;

export function drawStage(ctx: CanvasRenderingContext2D, st: StageCfg, t: number, shakeX = 0, shakeY = 0) {
  const W = 1280, H = 720;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  st.sky.forEach((c, i) => g.addColorStop(i / (st.sky.length - 1), c));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.translate(shakeX, shakeY);

  if (st.id === 'sandhill') drawSandHill(ctx, t, st);
  else if (st.id === 'hearing') drawHearing(ctx, t, st);
  else drawDavos(ctx, t, st);

  // floor
  const fg = ctx.createLinearGradient(0, FLOOR_Y, 0, H);
  fg.addColorStop(0, '#3a3440'); fg.addColorStop(1, '#16121c');
  ctx.fillStyle = fg; ctx.fillRect(0, FLOOR_Y, W, H - FLOOR_Y);
  ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(0, FLOOR_Y, W, 4);
  ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 80) { ctx.beginPath(); ctx.moveTo(x, FLOOR_Y + 20); ctx.lineTo(x - 30, H); ctx.stroke(); }

  ctx.restore();
}

function drawSandHill(ctx: CanvasRenderingContext2D, t: number, st: StageCfg) {
  // sun
  ctx.fillStyle = '#ffe9b0';
  ctx.beginPath(); ctx.arc(640, 240, 70, 0, Math.PI * 2); ctx.fill();
  // distant hills
  ctx.fillStyle = 'rgba(60,30,70,.7)';
  ctx.beginPath(); ctx.moveTo(0, 480);
  for (let x = 0; x <= 1280; x += 40) ctx.lineTo(x, 480 - Math.sin(x * 0.004 + 1) * 60);
  ctx.lineTo(1280, 600); ctx.lineTo(0, 600); ctx.fill();
  // VC office buildings
  ctx.fillStyle = '#2b1f3d';
  const bs = [[60, 300, 140, 300], [260, 360, 110, 240], [440, 280, 160, 320], [680, 340, 120, 260], [860, 260, 170, 340], [1090, 330, 130, 270]];
  for (const [x, y, w, h] of bs) {
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,210,122,.85)';
    for (let wy = y + 16; wy < y + h - 20; wy += 28)
      for (let wx = x + 12; wx < x + w - 14; wx += 26)
        if ((wx * 7 + wy * 13) % 5 < 3) ctx.fillRect(wx, wy, 14, 16);
    ctx.fillStyle = '#2b1f3d';
  }
  ctx.fillStyle = st.accent; ctx.font = '26px Bangers, Impact'; ctx.textAlign = 'center';
  ctx.fillText('SAND HILL CAPITAL', 220, 290);
  ctx.fillText('UNICORN RIDGE PARTNERS', 945, 252);
  // palm trees swaying
  for (const px of [150, 1140]) {
    ctx.strokeStyle = '#4a3020'; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.moveTo(px, 600); ctx.quadraticCurveTo(px + 20, 460, px + 10, 400); ctx.stroke();
    ctx.strokeStyle = '#2e6e3a'; ctx.lineWidth = 7;
    const sw = Math.sin(t * 1.2 + px) * 8;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath(); ctx.moveTo(px + 10, 400);
      ctx.quadraticCurveTo(px + 10 + i * 30 + sw, 360, px + 10 + i * 52 + sw, 396); ctx.stroke();
    }
  }
}

function drawHearing(ctx: CanvasRenderingContext2D, t: number, st: StageCfg) {
  // wood paneling
  ctx.fillStyle = '#4a3423'; ctx.fillRect(0, 380, 1280, 220);
  ctx.fillStyle = '#3a2818';
  for (let x = 0; x < 1280; x += 64) ctx.fillRect(x, 380, 6, 220);
  // flags
  for (const fx of [200, 1080]) {
    ctx.strokeStyle = '#8a6a30'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(fx, 380); ctx.lineTo(fx, 140); ctx.stroke();
    ctx.fillStyle = '#20355f'; ctx.fillRect(fx, 140, 60, 80);
    ctx.fillStyle = '#b03030'; ctx.fillRect(fx, 140, 60, 14); ctx.fillRect(fx, 168, 60, 14); ctx.fillRect(fx, 196, 60, 14);
  }
  // senators' bench + bobbing heads
  ctx.fillStyle = '#5a4228'; ctx.fillRect(180, 330, 920, 60);
  for (let i = 0; i < 7; i++) {
    const sx = 260 + i * 130, bob = Math.sin(t * 1.5 + i * 1.7) * 4;
    ctx.fillStyle = '#4a4a55'; ctx.fillRect(sx - 34, 300 + bob * 0.3, 68, 40); // torso
    ctx.fillStyle = '#e8c9a0'; ctx.beginPath(); ctx.arc(sx, 285 + bob, 20, 0, Math.PI * 2); ctx.fill(); // head
    ctx.fillStyle = i % 3 === 0 ? '#eee' : '#777';
    ctx.beginPath(); ctx.arc(sx, 278 + bob, 19, Math.PI, 0); ctx.fill();
    // mic
    ctx.strokeStyle = '#222'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(sx + 24, 330); ctx.lineTo(sx + 24, 312 + bob * 0.4); ctx.stroke();
  }
  // great seal-ish circle
  ctx.fillStyle = st.accent; ctx.beginPath(); ctx.arc(640, 160, 60, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#20355f'; ctx.font = '44px Bangers, Impact'; ctx.textAlign = 'center';
  ctx.fillText('☆', 640, 176);
  // press flashes
  if (Math.sin(t * 7) > 0.92) { ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fillRect(0, 380, 1280, 120); }
}

function drawDavos(ctx: CanvasRenderingContext2D, t: number, _st: StageCfg) {
  // stars
  ctx.fillStyle = 'rgba(255,255,255,.8)';
  for (let i = 0; i < 60; i++) { const x = (i * 197) % 1280, y = (i * 89) % 300; ctx.fillRect(x, y, 2, 2); }
  // moon
  ctx.fillStyle = '#f4f0dd'; ctx.beginPath(); ctx.arc(1050, 130, 45, 0, Math.PI * 2); ctx.fill();
  // mountains
  ctx.fillStyle = '#33517e';
  ctx.beginPath(); ctx.moveTo(0, 600);
  for (let x = 0; x <= 1280; x += 80) ctx.lineTo(x, 600 - 140 - Math.abs(Math.sin(x * 0.006 + 2)) * 120);
  ctx.lineTo(1280, 600); ctx.fill();
  ctx.fillStyle = '#d8e8f8';
  ctx.beginPath(); ctx.moveTo(0, 600);
  for (let x = 0; x <= 1280; x += 80) ctx.lineTo(x, 600 - 140 - Math.abs(Math.sin(x * 0.006 + 2)) * 120 - 30);
  ctx.lineTo(1280, 600); ctx.fill();
  // chalets with warm windows
  for (const [cx, cw] of [[180, 160], [560, 200], [960, 150]] as const) {
    ctx.fillStyle = '#3d2b1c'; ctx.fillRect(cx, 480, cw, 120);
    ctx.fillStyle = '#2a1c10'; ctx.beginPath(); ctx.moveTo(cx - 14, 480); ctx.lineTo(cx + cw / 2, 430); ctx.lineTo(cx + cw + 14, 480); ctx.fill();
    ctx.fillStyle = '#ffdf8a';
    for (let wx = cx + 18; wx < cx + cw - 20; wx += 40) ctx.fillRect(wx, 505, 22, 28);
  }
  // private jet flying across
  const jx = ((t * 60) % 1600) - 160, jy = 110 + Math.sin(t * 0.8) * 12;
  ctx.fillStyle = '#e8ecf2';
  ctx.beginPath(); ctx.ellipse(jx, jy, 40, 8, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(jx - 10, jy - 4); ctx.lineTo(jx - 34, jy - 18); ctx.lineTo(jx - 26, jy - 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(jx + 8, jy - 4); ctx.lineTo(jx + 30, jy - 16); ctx.lineTo(jx + 24, jy - 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fillRect(jx - 90, jy - 1, 48, 2);
  // snow
  ctx.fillStyle = 'rgba(255,255,255,.7)';
  for (let i = 0; i < 40; i++) {
    const sx = (i * 173 + t * 30) % 1280, sy = (i * 97 + t * 50) % 560;
    ctx.beginPath(); ctx.arc(sx, sy, 2, 0, Math.PI * 2); ctx.fill();
  }
}
