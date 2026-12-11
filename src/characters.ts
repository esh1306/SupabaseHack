// Procedural big-head caricature fighters. Everything drawn, zero assets.
import type { FighterCfg } from './data';

export interface Pose {
  x: number; y: number;          // feet position
  facing: 1 | -1;
  t: number;                     // global time seconds
  state: string;                 // idle|walk|jump|crouch|attack|hit|block|down|win|intro
  moveKind?: 'punch' | 'kick' | 'upper' | 'grab' | 'special' | 'sweep';
  movePhase?: number;            // 0..1 progress of attack anim
  hitFlash?: boolean;
  squashX?: number; squashY?: number;
  hp?: number;
}

const HEAD_R = 46;          // huge head
const BODY_H = 70;          // small body
const LEG_H = 42;

function limb(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, w: number, color: string) {
  ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

export function drawFighter(ctx: CanvasRenderingContext2D, cfg: FighterCfg, p: Pose) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(p.facing * (p.squashX ?? 1), p.squashY ?? 1);

  const bob = p.state === 'idle' ? Math.sin(p.t * 3 + p.x * 0.01) * 3 : 0;
  const crouch = p.state === 'crouch' || p.moveKind === 'sweep' ? 0.68 : 1;
  const down = p.state === 'down';
  const ph = p.movePhase ?? 0;

  if (down) { ctx.rotate(-0.4); ctx.translate(0, -10); }

  const hipY = -LEG_H * crouch;
  const chestY = hipY - BODY_H * crouch + bob * 0.4;
  const headY = chestY - HEAD_R - 6 + bob * 0.6;

  // shadow
  ctx.fillStyle = 'rgba(0,0,0,.3)';
  ctx.beginPath(); ctx.ellipse(0, 2, 46, 9, 0, 0, Math.PI * 2); ctx.fill();

  const skin = cfg.skin, outfit = cfg.outfit;

  // ---- legs ----
  let legSwing = 0;
  if (p.state === 'walk') legSwing = Math.sin(p.t * 10) * 14;
  if (p.state === 'jump') legSwing = 10;
  const legCol = p.state === 'jump' ? outfit : shade(outfit, -30);
  // kicking leg
  const kicking = (p.moveKind === 'kick' || p.moveKind === 'sweep' || p.moveKind === 'special') && p.state === 'attack';
  let kx = 0, ky = 0;
  if (kicking) {
    const ext = Math.sin(Math.min(1, ph) * Math.PI); // extend then retract
    if (p.moveKind === 'sweep') { kx = 70 * ext; ky = -8; }
    else { kx = 62 * ext; ky = -46 * ext - 14; }
  }
  limb(ctx, -8, hipY, -10 + (kicking ? -legSwing : legSwing * 0.6), 0, 11, legCol);
  limb(ctx, 8, hipY, 12 + kx + (kicking ? 0 : -legSwing), kicking ? ky : 0, 11, legCol);
  if (kicking) { // shoe on kick leg
    ctx.fillStyle = '#111';
    ctx.beginPath(); ctx.ellipse(12 + kx + 6, ky - 4, 10, 6, 0, 0, Math.PI * 2); ctx.fill();
  } else {
    ctx.fillStyle = '#111';
    ctx.beginPath(); ctx.ellipse(-10 + legSwing * 0.6 + 3, -2, 9, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(12 - legSwing + 3, -2, 9, 5, 0, 0, Math.PI * 2); ctx.fill();
  }

  // ---- torso ----
  ctx.fillStyle = outfit;
  const torsoW = cfg.look.leather ? 44 : 40;
  roundRect(ctx, -torsoW / 2, chestY - 4, torsoW, BODY_H * crouch + 8, 12); ctx.fill();
  // accent stripe
  ctx.fillStyle = cfg.accent;
  ctx.fillRect(-torsoW / 2, chestY + BODY_H * crouch * 0.45, torsoW, 7);
  if (cfg.look.leather) { // leather sheen
    ctx.fillStyle = 'rgba(255,255,255,.15)';
    ctx.fillRect(-torsoW / 2 + 5, chestY, 6, BODY_H * crouch);
  }
  if (cfg.look.hoodie) {
    ctx.fillStyle = shade(outfit, -18);
    roundRect(ctx, -14, chestY + 8, 28, 12, 5); ctx.fill();
  }

  // ---- arms ----
  const shY = chestY + 12;
  let frontX = 20, frontY = shY + 24, backX = -14, backY = shY + 22;
  const punching = (p.moveKind === 'punch' || p.moveKind === 'upper' || p.moveKind === 'grab' || p.moveKind === 'special') && p.state === 'attack';
  if (p.state === 'block') { frontX = 26; frontY = shY - 6; backX = 20; backY = shY + 4; }
  else if (p.state === 'hit') { frontX = -22; frontY = shY + 10; backX = -28; backY = shY + 18; }
  else if (punching) {
    const ext = Math.sin(Math.min(1, ph) * Math.PI);
    if (p.moveKind === 'upper') { frontX = 30 * ext + 12; frontY = shY - 58 * ext; }
    else if (p.moveKind === 'grab') { frontX = 55 * ext + 14; frontY = shY + 4; backX = 40 * ext; backY = shY + 8; }
    else { frontX = 58 * ext + 12; frontY = shY + 6 - 10 * ext; backX = -16; backY = shY + 20; }
  } else if (p.state === 'win') { frontX = 24; frontY = shY - 55; backX = -24; backY = shY - 45 + Math.sin(p.t * 8) * 6; }
  else if (p.state === 'jump') { frontX = 24; frontY = shY + 6; backX = -20; backY = shY + 8; }
  else { frontY += Math.sin(p.t * 3) * 3; backY += Math.sin(p.t * 3 + 1) * 3; }

  limb(ctx, 14, shY, frontX, frontY, 10, outfit);
  limb(ctx, -12, shY + 2, backX, backY, 10, shade(outfit, -25));
  // fists
  ctx.fillStyle = skin;
  ctx.beginPath(); ctx.arc(frontX, frontY, 8, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(backX, backY, 7, 0, Math.PI * 2); ctx.fill();

  // weapon props during specials
  if (p.state === 'attack' && p.moveKind === 'special' && ph > 0.15 && ph < 0.7) {
    drawWeapon(ctx, cfg, frontX, frontY, ph);
  }

  // ---- head (huge) ----
  const hy = down ? headY + 18 : headY;
  // neck
  ctx.fillStyle = shade(skin, -15); ctx.fillRect(-7, hy + HEAD_R * 0.8, 14, 14);

  if (p.hitFlash) { ctx.filter = 'brightness(2.2)'; }
  ctx.fillStyle = skin;
  if (cfg.look.robot) {
    roundRect(ctx, -HEAD_R + 4, hy - HEAD_R + 6, HEAD_R * 2 - 8, HEAD_R * 2 - 6, 14); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(-HEAD_R + 4, hy - HEAD_R + 6, HEAD_R * 2 - 8, 10);
  } else {
    ctx.beginPath(); ctx.ellipse(0, hy, HEAD_R, HEAD_R * 0.96, 0, 0, Math.PI * 2); ctx.fill();
  }

  // hair
  ctx.fillStyle = cfg.hair;
  if (cfg.look.bald) {
    ctx.beginPath(); ctx.ellipse(-HEAD_R * 0.55, hy + 6, 7, 14, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(HEAD_R * 0.55, hy + 6, 7, 14, 0, 0, Math.PI * 2); ctx.fill();
    // bald glint
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.beginPath(); ctx.ellipse(12, hy - HEAD_R * 0.62, 10, 6, -0.4, 0, Math.PI * 2); ctx.fill();
  } else if (cfg.look.grey) {
    ctx.beginPath(); ctx.ellipse(0, hy - HEAD_R * 0.62, HEAD_R * 0.92, HEAD_R * 0.5, 0, Math.PI, 0); ctx.fill();
  } else {
    ctx.beginPath(); ctx.ellipse(0, hy - HEAD_R * 0.66, HEAD_R * 0.95, HEAD_R * 0.55, 0, Math.PI, 0); ctx.fill();
    ctx.beginPath(); ctx.ellipse(-HEAD_R * 0.9, hy - HEAD_R * 0.25, 7, 16, 0, 0, Math.PI * 2); ctx.fill();
  }
  // beard
  if (cfg.look.beard) {
    ctx.fillStyle = 'rgba(60,42,28,.85)';
    ctx.beginPath(); ctx.ellipse(6, hy + HEAD_R * 0.55, HEAD_R * 0.6, HEAD_R * 0.35, 0, 0, Math.PI); ctx.fill();
  }
  // cowboy hat
  if (cfg.look.hat) {
    ctx.fillStyle = '#6d4a2f';
    ctx.beginPath(); ctx.ellipse(0, hy - HEAD_R * 0.78, HEAD_R * 1.15, 10, 0, 0, Math.PI * 2); ctx.fill();
    roundRect(ctx, -26, hy - HEAD_R * 1.45, 52, HEAD_R * 0.7, 8); ctx.fill();
  }
  // headset strap (zuck)
  if (cfg.look.headset) {
    ctx.fillStyle = '#222'; ctx.fillRect(-HEAD_R, hy - 14, HEAD_R * 2, 26);
    ctx.fillStyle = '#555'; ctx.fillRect(HEAD_R - 10, hy - 14, 10, 26);
  }
  // hoodie hood behind head
  if (cfg.look.hoodie) {
    ctx.strokeStyle = shade(cfg.outfit, -20); ctx.lineWidth = 12;
    ctx.beginPath(); ctx.arc(0, hy, HEAD_R + 4, Math.PI * 0.75, Math.PI * 2.25); ctx.stroke();
  }

  // eyes
  const eyeY = hy - (cfg.look.headset ? -2 : 6);
  const hit = p.state === 'hit' || down;
  const ey = cfg.look.headset ? '#8fd0ff' : '#fff';
  const er = cfg.look.bigeyes ? 13 : 9;
  for (const s of [1, -1]) {
    const ex = s * 16 + (cfg.look.robot ? 0 : 4);
    ctx.fillStyle = ey;
    ctx.beginPath(); ctx.ellipse(ex, eyeY, er, er * 1.15, 0, 0, Math.PI * 2); ctx.fill();
    if (hit) { // X eyes
      ctx.strokeStyle = '#222'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(ex - 5, eyeY - 5); ctx.lineTo(ex + 5, eyeY + 5);
      ctx.moveTo(ex + 5, eyeY - 5); ctx.lineTo(ex - 5, eyeY + 5); ctx.stroke();
    } else {
      ctx.fillStyle = cfg.look.headset ? '#0af' : '#222';
      ctx.beginPath(); ctx.arc(ex + 3, eyeY + 1, cfg.look.bigeyes ? 5 : 4, 0, Math.PI * 2); ctx.fill();
      if (cfg.look.bigeyes) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex + 5, eyeY - 2, 2, 0, Math.PI * 2); ctx.fill(); }
    }
  }
  // glasses
  if (cfg.look.glasses) {
    ctx.strokeStyle = '#333'; ctx.lineWidth = 2.5;
    ctx.strokeRect(-28, eyeY - 10, 22, 18); ctx.strokeRect(6, eyeY - 10, 22, 18);
    ctx.beginPath(); ctx.moveTo(-6, eyeY - 2); ctx.lineTo(6, eyeY - 2); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fillRect(-26, eyeY - 8, 8, 14);
  }
  // eyebrows
  ctx.strokeStyle = cfg.look.bald ? '#555' : cfg.hair; ctx.lineWidth = 4;
  const angry = p.state === 'attack';
  ctx.beginPath();
  ctx.moveTo(-26, eyeY - 16 + (angry ? 5 : 0)); ctx.lineTo(-8, eyeY - 18 - (angry ? 4 : 0));
  ctx.moveTo(26, eyeY - 16 + (angry ? 5 : 0)); ctx.lineTo(8, eyeY - 18 - (angry ? 4 : 0));
  ctx.stroke();

  // mouth
  ctx.strokeStyle = '#7a3b2e'; ctx.fillStyle = '#8e3a2c'; ctx.lineWidth = 3;
  if (p.state === 'attack' || hit || down) {
    ctx.beginPath(); ctx.ellipse(8, hy + 24, 12, hit ? 11 : 8, 0, 0, Math.PI * 2); ctx.fill();
  } else if (cfg.look.robot || cfg.look.calm) {
    ctx.beginPath(); ctx.moveTo(-8, hy + 26); ctx.lineTo(20, hy + 24); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.arc(8, hy + 22, 10, 0.15, Math.PI - 0.15); ctx.stroke();
  }

  // sink prop (husk intro)
  if (cfg.look.sink && p.state === 'intro') {
    ctx.fillStyle = '#c0c8d0';
    roundRect(ctx, 30, shY - 30, 34, 26, 6); ctx.fill();
    ctx.fillStyle = '#8a939c'; ctx.fillRect(42, shY - 40, 10, 12);
  }
  ctx.filter = 'none';
  ctx.restore();
}

function drawWeapon(ctx: CanvasRenderingContext2D, cfg: FighterCfg, x: number, y: number, ph: number) {
  const t = Math.sin(ph * Math.PI);
  switch (cfg.id) {
    case 'husk': { // cybertruck wedge
      ctx.fillStyle = '#9aa4ad';
      ctx.beginPath(); ctx.moveTo(x - 10, y); ctx.lineTo(x + 55 * t, y - 22); ctx.lineTo(x + 62 * t, y + 4); ctx.lineTo(x - 8, y + 8); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(x + 8, y + 10, 7, 0, Math.PI * 2); ctx.arc(x + 46 * t, y + 10, 7, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'zuck': { // VR headset box on a stick
      ctx.fillStyle = '#1a1a22'; ctx.fillRect(x + 20 * t, y - 18, 34, 24);
      ctx.fillStyle = '#4af'; ctx.fillRect(x + 24 * t, y - 12, 26, 12);
      break;
    }
    case 'bozos': { // prime box
      ctx.fillStyle = '#c98f3f';
      ctx.save(); ctx.translate(x + 30 * t, y - 6); ctx.rotate(ph * 2);
      ctx.fillRect(-18, -14, 36, 28); ctx.restore();
      ctx.fillStyle = '#1a6fd4'; ctx.font = '10px Impact'; ctx.fillText('prime', x + 16 * t, y - 2);
      break;
    }
    case 'altmode': { // glowing beam orb
      const g = ctx.createRadialGradient(x + 30 * t, y - 8, 2, x + 30 * t, y - 8, 26);
      g.addColorStop(0, '#bfffe8'); g.addColorStop(1, 'rgba(16,169,160,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x + 30 * t, y - 8, 26, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'tim': { // monitor stand
      ctx.fillStyle = '#d5d9de';
      ctx.fillRect(x + 24 * t, y - 26, 8, 30); ctx.fillRect(x + 8 * t, y - 34, 40, 10);
      ctx.fillStyle = '#333'; ctx.font = '9px Impact'; ctx.fillText('$999', x + 10 * t, y - 26);
      break;
    }
    case 'jensen': { // GPU card
      ctx.fillStyle = '#1c1c1c';
      ctx.save(); ctx.translate(x + 28 * t, y - 10); ctx.rotate(-0.4);
      ctx.fillRect(-8, -10, 44, 20); ctx.fillStyle = '#76b900'; ctx.fillRect(-8, -10, 44, 5);
      ctx.restore();
      break;
    }
  }
}

export function drawPortrait(ctx: CanvasRenderingContext2D, cfg: FighterCfg, x: number, y: number, r: number, t: number, sel: boolean) {
  ctx.save();
  ctx.translate(x, y);
  const bob = Math.sin(t * 2.5 + x) * 2;
  // reuse fighter draw at head-only scale: simplest — draw head like drawFighter does
  ctx.fillStyle = cfg.skin;
  ctx.beginPath(); ctx.ellipse(0, bob, r, r * 0.95, 0, 0, Math.PI * 2); ctx.fill();
  if (cfg.look.bald) {
    ctx.fillStyle = cfg.hair;
    ctx.beginPath(); ctx.ellipse(-r * 0.55, bob + r * 0.15, r * 0.16, r * 0.3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(r * 0.55, bob + r * 0.15, r * 0.16, r * 0.3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.beginPath(); ctx.ellipse(r * 0.25, bob - r * 0.6, r * 0.22, r * 0.13, -0.4, 0, Math.PI * 2); ctx.fill();
  } else {
    ctx.fillStyle = cfg.hair;
    ctx.beginPath(); ctx.ellipse(0, bob - r * 0.65, r * 0.95, r * 0.55, 0, Math.PI, 0); ctx.fill();
  }
  if (cfg.look.beard) { ctx.fillStyle = 'rgba(60,42,28,.85)'; ctx.beginPath(); ctx.ellipse(r * 0.15, bob + r * 0.55, r * 0.6, r * 0.35, 0, 0, Math.PI); ctx.fill(); }
  if (cfg.look.hat) { ctx.fillStyle = '#6d4a2f'; ctx.beginPath(); ctx.ellipse(0, bob - r * 0.78, r * 1.15, r * 0.2, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(-r * 0.55, bob - r * 1.45, r * 1.1, r * 0.7); }
  if (cfg.look.headset) { ctx.fillStyle = '#222'; ctx.fillRect(-r, bob - r * 0.3, r * 2, r * 0.55); }
  const eyeY = bob + r * 0.05;
  for (const s of [1, -1]) {
    ctx.fillStyle = cfg.look.headset ? '#8fd0ff' : '#fff';
    ctx.beginPath(); ctx.ellipse(s * r * 0.32 + r * 0.06, eyeY, r * (cfg.look.bigeyes ? 0.26 : 0.19), r * (cfg.look.bigeyes ? 0.3 : 0.22), 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(s * r * 0.32 + r * 0.13, eyeY + 2, r * 0.09, 0, Math.PI * 2); ctx.fill();
  }
  if (cfg.look.glasses) {
    ctx.strokeStyle = '#333'; ctx.lineWidth = 2;
    ctx.strokeRect(-r * 0.62, eyeY - r * 0.22, r * 0.45, r * 0.4); ctx.strokeRect(r * 0.14, eyeY - r * 0.22, r * 0.45, r * 0.4);
  }
  ctx.strokeStyle = '#7a3b2e'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(r * 0.15, bob + r * 0.55, r * 0.22, 0.15, Math.PI - 0.15); ctx.stroke();
  if (sel) {
    ctx.strokeStyle = '#ffe14d'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.ellipse(0, bob, r + 6, r * 0.95 + 6, 0, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, (n >> 16) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return `rgb(${r},${g},${b})`;
}
