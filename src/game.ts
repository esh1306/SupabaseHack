import { FighterDef, MoveKey } from './fighters'

export const W = 960, H = 540, GY = 450
export const ROUND_TIME = 60

export interface Input { left: boolean; right: boolean; jump: boolean; block?: boolean; pressed: MoveKey[] }
export const emptyInput = (): Input => ({ left: false, right: false, jump: false, pressed: [] })

// equal damage for everyone
const DMG: Record<MoveKey, number> = { punch: 6, kick: 9, grab: 13, super: 30 }
const RANGE: Record<MoveKey, number> = { punch: 135, kick: 160, grab: 115, super: 210 }
const CD: Record<MoveKey, number> = { punch: 0.28, kick: 0.45, grab: 0.8, super: 1.0 }

// pose sprites: public/fighters/<id>.png (idle), -punch, -kick, -special (grab/super), -hit, -win. Missing pose falls back (special -> punch -> idle, others -> idle).
// ax/ay = body anchor (hip x, feet y) in source px, measured by hand. All art faces roughly camera/right.
interface Spr { img: HTMLImageElement; ax: number; ay: number }
const SPRITE_ANCHOR: Record<string, [number, number]> = {
  jen: [420, 1104], 'jen-punch': [420, 1107], 'jen-kick': [420, 967],
  salt: [455, 1097], 'salt-punch': [468, 1085], 'salt-kick': [430, 1064],
  sink: [500, 1093], 'sink-punch': [475, 1098], 'sink-kick': [440, 1059],
  don: [432, 1110], 'don-punch': [432, 1110], 'don-kick': [432, 1110],
}
const SPRITE_H = 260 / 1060 // display px per source px (idle body ~260px tall)
const sprites: Record<string, Spr | null> = {}
export function loadSprites(ids: string[]) {
  for (const id of ids) for (const pose of ['', '-punch', '-kick', '-special', '-hit', '-win']) {
    const key = id + pose
    if (key in sprites) continue
    sprites[key] = null
    const img = new Image()
    img.onload = () => { const [ax, ay] = SPRITE_ANCHOR[key] || autoAnchor(img); sprites[key] = { img, ax, ay } }
    img.onerror = () => { sprites[key] = null }
    img.src = `/fighters/${key}.png`
  }
}
// estimate anchor for poses without a hand-measured one: head centre x, lowest opaque pixel y
function autoAnchor(img: HTMLImageElement): [number, number] {
  try {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let top = -1, bot = -1
    for (let y = 0; y < c.height; y++) {
      let any = false
      for (let x = 0; x < c.width; x += 3) if (d[(y * c.width + x) * 4 + 3] > 40) { any = true; break }
      if (any) { if (top < 0) top = y; bot = y }
    }
    if (top < 0) return [img.width / 2, img.height]
    const ch = bot - top
    let sx = 0, n = 0
    for (let y = top + Math.floor(ch * 0.04); y < top + ch * 0.2; y += 3)
      for (let x = 0; x < c.width; x += 3) if (d[(y * c.width + x) * 4 + 3] > 40) { sx += x; n++ }
    return [n ? sx / n : img.width / 2, bot + 1]
  } catch { return [img.width / 2, img.height] }
}
function poseSprite(id: string, pose: string): Spr | null {
  if (pose === '-special') return sprites[id + '-special'] || sprites[id + '-punch'] || sprites[id] || null
  return (pose && sprites[id + pose]) || sprites[id] || null
}

const tintCache = new Map<HTMLImageElement, HTMLCanvasElement>()
function tinted(img: HTMLImageElement): HTMLCanvasElement {
  let c = tintCache.get(img)
  if (!c) {
    c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0); g.globalCompositeOperation = 'source-atop'
    g.fillStyle = 'rgba(255,40,40,0.6)'; g.fillRect(0, 0, c.width, c.height)
    tintCache.set(img, c)
  }
  return c
}

// per-character feel: walk speed, idle bob amplitude/rate, walk bounce, phase offset
const STYLE: Record<string, { spd: number; bob: number; bobRate: number; wb: number; ph: number }> = {
  jen: { spd: 275, bob: 3, bobRate: 2.2, wb: 5, ph: 0 },
  salt: { spd: 320, bob: 2, bobRate: 3.4, wb: 7, ph: 1.7 },
  sink: { spd: 300, bob: 4, bobRate: 1.7, wb: 4, ph: 3.1 },
  don: { spd: 260, bob: 3.5, bobRate: 2.8, wb: 9, ph: 4.6 },
}
const styleOf = (id: string) => STYLE[id] || STYLE.jen

interface Float { x: number; y: number; text: string; t: number; color: string }
interface Fx { x: number; y: number; t: number; kind: MoveKey; face: number }

class Fighter {
  x = 0; y = 0; vy = 0; face = 1
  hp = 100; meter = 0; cd = 0; atk = 0; atkMove: MoveKey = 'punch'; stun = 0; flash = 0
  wins = 0
  walking = false; walkPh = 0; land = 0; koRot = 0; pose: MoveKey = 'punch'; poseT = 0; hitT = 0
  blocking = false; trail = 100; trailDelay = 0
  combo = 0; comboT = 0
  dashT = 0; dashDir = 0; prevL = false; prevR = false; lastTapL = -9; lastTapR = -9
  bubble: { text: string; t: number } | null = null
  constructor(public def: FighterDef, public side: 0 | 1) {}
  say(text: string, t = 2.0) { this.bubble = { text, t } }
}

export interface MatchResult { winnerIdx: 0 | 1; p1: string; p2: string; wins: [number, number]; hpSum: [number, number] }

export class Match {
  f: [Fighter, Fighter]
  phase: 'intro' | 'fight' | 'roundEnd' | 'matchEnd' = 'intro'
  pt = 0
  timer = ROUND_TIME
  round = 1
  banner = ''
  floats: Float[] = []
  fx: Fx[] = []
  superFlash: { text: string; t: number } | null = null
  sparks: { x: number; y: number; t: number; big: boolean; blue?: boolean }[] = []
  shake = 0; clock = 0
  roundWinner: Fighter | null = null
  hitStop = 0
  hpSum: [number, number] = [0, 0]
  done = false
  onEnd: (r: MatchResult) => void
  constructor(a: FighterDef, b: FighterDef, onEnd: (r: MatchResult) => void) {
    this.f = [new Fighter(a, 0), new Fighter(b, 1)]
    this.onEnd = onEnd
    this.resetRound(true)
  }

  resetRound(first: boolean) {
    const [a, b] = this.f
    a.x = 260; b.x = W - 260; a.face = 1; b.face = -1
    for (const p of this.f) { p.hp = 100; p.meter = 0; p.y = 0; p.vy = 0; p.stun = 0; p.cd = 0; p.atk = 0; p.flash = 0; p.koRot = 0; p.walking = false; p.poseT = 0; p.hitT = 0; p.trail = 100; p.combo = 0; p.comboT = 0; p.dashT = 0; p.blocking = false }; this.roundWinner = null
    this.timer = ROUND_TIME
    this.phase = 'intro'; this.pt = 0
    this.banner = `ROUND ${this.round}...`
    if (first) { a.say(a.def.intro, 2.2); b.say(b.def.intro, 2.2) } else { a.bubble = null; b.bubble = null }
  }

  private act(me: Fighter, opp: Fighter, m: MoveKey) {
    if (me.cd > 0 || me.stun > 0 || me.atk > 0) return
    if (m === 'super' && me.meter < 100) return
    if (m === 'grab' && (me.y > 5 || opp.y > 5)) return
    me.atk = m === 'super' ? 0.5 : 0.22; me.atkMove = m; me.cd = CD[m]
    me.pose = m; me.poseT = 0.42
    const mv = me.def.moves[m]
    me.say(mv.quips[Math.floor(Math.random() * mv.quips.length)] + '  [' + mv.name + ']', 2.2)
    if (m === 'super') { me.meter = 0; this.superFlash = { text: mv.name, t: 0.9 } }
    const dx = (opp.x - me.x) * me.face
    const inRange = dx > -20 && dx < RANGE[m] && Math.abs(opp.y - me.y) < 90
    if (!inRange) this.fx.push({ x: me.x + me.face * 70, y: GY - 120 - me.y, t: 0.25, kind: m, face: me.face })
    if (inRange && opp.blocking && m !== 'grab' && m !== 'super') {
      // blocked: chip damage, blue spark, tiny push
      const chip = Math.max(1, Math.round(DMG[m] * 0.15))
      opp.hp = Math.max(0, opp.hp - chip); opp.trailDelay = 0.5
      opp.x += me.face * 14; me.x -= me.face * 10
      opp.meter = Math.min(100, opp.meter + 4)
      this.floats.push({ x: opp.x, y: GY - 230 - opp.y, text: 'BLOCK -' + chip, t: 0.7, color: '#7fd4ff' })
      this.sparks.push({ x: (me.x + opp.x) / 2 + me.face * 20, y: GY - 140, t: 0.2, big: false, blue: true })
      this.hitStop = 0.04
    } else if (inRange) {
      opp.hp = Math.max(0, opp.hp - DMG[m])
      opp.stun = m === 'super' ? 0.6 : m === 'grab' ? 0.5 : 0.28
      opp.flash = 0.2; opp.hitT = 0.35; opp.trailDelay = 0.5
      opp.x += me.face * (m === 'super' ? 90 : m === 'punch' ? 22 : 45)
      this.hitStop = m === 'super' ? 0.12 : 0.06
      me.combo = me.comboT > 0 ? me.combo + 1 : 1
      me.comboT = 1.3
      if (m === 'super') { opp.vy = 700 }
      me.meter = Math.min(100, me.meter + (m === 'super' ? 0 : 14))
      opp.meter = Math.min(100, opp.meter + 8)
      this.floats.push({ x: opp.x, y: GY - 230 - opp.y, text: '-' + DMG[m], t: 0.8, color: '#ff4d6d' })
      this.sparks.push({ x: opp.x - me.face * 25, y: GY - 140 - opp.y, t: 0.22, big: m === 'super' || m === 'grab' })
      this.shake = m === 'super' ? 0.35 : m === 'grab' ? 0.2 : 0.12
    }
  }

  update(dt: number, inputs: [Input, Input]) {
    this.pt += dt; this.clock += dt
    this.shake = Math.max(0, this.shake - dt)
    this.sparks = this.sparks.filter(s => (s.t -= dt) > 0)
    for (const p of this.f) {
      p.land = Math.max(0, p.land - dt)
      p.poseT = Math.max(0, p.poseT - dt)
      p.hitT = Math.max(0, p.hitT - dt)
      if (p.comboT > 0) { p.comboT -= dt; if (p.comboT <= 0) p.combo = 0 }
      // delayed red drain trail
      if (p.trail > p.hp) { if (p.trailDelay > 0) p.trailDelay -= dt; else p.trail = Math.max(p.hp, p.trail - dt * 45) } else p.trail = p.hp
      // KO fall
      const down = (this.phase === 'roundEnd' || this.phase === 'matchEnd') && p.hp <= 0
      p.koRot += ((down ? 1 : 0) - p.koRot) * Math.min(1, dt * 7)
    }
    for (const p of this.f) { if (p.bubble) { p.bubble.t -= dt; if (p.bubble.t <= 0) p.bubble = null } }
    this.floats = this.floats.filter(f => (f.t -= dt) > 0)
    this.fx = this.fx.filter(f => (f.t -= dt) > 0)
    if (this.superFlash && (this.superFlash.t -= dt) <= 0) this.superFlash = null

    if (this.phase === 'intro') {
      if (this.pt > 2.2) { this.phase = 'fight'; this.pt = 0; this.banner = 'FIGHT!' }
      return
    }
    if (this.phase === 'roundEnd') {
      if (this.pt > 3.2) {
        const [a, b] = this.f
        if (a.wins >= 2 || b.wins >= 2) { this.phase = 'matchEnd'; this.pt = 0; this.finish() }
        else { this.round++; this.resetRound(false) }
      }
      return
    }
    if (this.phase === 'matchEnd') return

    if (this.hitStop > 0) { this.hitStop -= dt; return }
    this.timer -= dt
    if (this.pt > 0.8) this.banner = ''
    for (let i = 0; i < 2; i++) {
      const me = this.f[i], opp = this.f[1 - i], inp = inputs[i]
      me.cd -= dt; me.flash -= dt
      if (me.atk > 0) me.atk -= dt
      if (me.stun > 0) me.stun -= dt
      // physics
      const wasAir = me.y > 0
      if (me.y > 0 || me.vy > 0) {
        me.y += me.vy * dt; me.vy -= 2400 * dt
        if (me.y <= 0) { me.y = 0; me.vy = 0; if (wasAir) me.land = 0.14 }
      }
      me.walking = false
      // double-tap dash
      if (inp.left && !me.prevL) { if (this.clock - me.lastTapL < 0.26) { me.dashT = 0.16; me.dashDir = -1 } me.lastTapL = this.clock }
      if (inp.right && !me.prevR) { if (this.clock - me.lastTapR < 0.26) { me.dashT = 0.16; me.dashDir = 1 } me.lastTapR = this.clock }
      me.prevL = inp.left; me.prevR = inp.right
      me.blocking = !!inp.block && me.stun <= 0 && me.y === 0 && me.atk <= 0
      if (me.blocking) me.dashT = 0
      if (me.dashT > 0 && me.stun <= 0) { me.dashT -= dt; me.x += me.dashDir * 950 * dt }
      if (me.stun <= 0 && !me.blocking) {
        const sp = styleOf(me.def.id).spd
        if (inp.left) { me.x -= sp * dt; me.walking = true }
        if (inp.right) { me.x += sp * dt; me.walking = true }
        if (inp.jump && me.y === 0 && me.vy === 0) me.vy = 900
        for (const m of inp.pressed) this.act(me, opp, m)
      } else if (me.stun <= 0) {
        inp.pressed.length = 0
      }
      if (me.y === 0) me.face = opp.x >= me.x ? 1 : -1
      if (me.walking && me.y === 0) me.walkPh += dt * 11
      me.x = Math.max(60, Math.min(W - 60, me.x))
    }
    // soft push apart
    const [a, b] = this.f
    if (a.y < 60 && b.y < 60 && Math.abs(a.x - b.x) < 95) {
      const push = (95 - Math.abs(a.x - b.x)) / 2 * (a.x <= b.x ? 1 : -1)
      a.x -= push; b.x += push
    }
    // round end?
    if (a.hp <= 0 || b.hp <= 0 || this.timer <= 0) this.endRound()
  }

  private endRound() {
    const [a, b] = this.f
    this.timer = Math.max(0, this.timer)
    const ko = a.hp <= 0 || b.hp <= 0
    let w: Fighter | null = a.hp > b.hp ? a : b.hp > a.hp ? b : null
    this.phase = 'roundEnd'; this.pt = 0
    if (w) {
      w.wins++; this.hpSum[w.side] += w.hp
      this.roundWinner = w
      const l = w === a ? b : a
      this.banner = ko ? 'K.O.!' : 'TIME!'
      l.say(l.def.ko, 3); w.say(w.def.win, 3)
    } else { this.banner = 'DRAW'; a.bubble = b.bubble = null; this.roundWinner = null }
  }

  private finish() {
    if (this.done) return
    this.done = true
    const [a, b] = this.f
    const wi: 0 | 1 = a.wins > b.wins ? 0 : 1
    this.onEnd({ winnerIdx: wi, p1: a.def.id, p2: b.def.id, wins: [a.wins, b.wins], hpSum: this.hpSum })
  }

  // ---------------- drawing ----------------
  draw(ctx: CanvasRenderingContext2D) {
    ctx.save()
    if (this.shake > 0) { const m = this.shake * 40; ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m) }
    // bg
    const g = ctx.createLinearGradient(0, 0, 0, H)
    g.addColorStop(0, '#1a1040'); g.addColorStop(0.7, '#3b1f6b'); g.addColorStop(1, '#0f0a24')
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    for (let i = 0; i < 12; i++) ctx.fillRect(40 + i * 80, 120 + (i % 3) * 20, 50, 200 - (i % 4) * 30)
    ctx.fillStyle = '#241346'; ctx.fillRect(0, GY, W, H - GY)
    ctx.fillStyle = '#ff2e93'; ctx.fillRect(0, GY, W, 4)

    for (const p of this.f) this.drawFighter(ctx, p)
    for (const e of this.fx) this.drawFx(ctx, e)
    for (const s of this.sparks) this.drawSpark(ctx, s)
    ctx.restore()
    for (const f of this.floats) {
      ctx.fillStyle = f.color; ctx.font = 'bold 26px sans-serif'; ctx.textAlign = 'center'
      ctx.fillText(f.text, f.x, f.y - (0.8 - f.t) * 50)
    }
    for (const p of this.f) if (p.bubble) this.drawBubble(ctx, p)
    this.drawHud(ctx)
    if (this.superFlash) {
      ctx.fillStyle = `rgba(255,255,255,${this.superFlash.t * 0.4})`; ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = '#ffe14d'; ctx.strokeStyle = '#000'; ctx.lineWidth = 6
      ctx.font = 'bold 40px sans-serif'; ctx.textAlign = 'center'
      ctx.strokeText(this.superFlash.text.toUpperCase(), W / 2, 200); ctx.fillText(this.superFlash.text.toUpperCase(), W / 2, 200)
    }
    if (this.banner) {
      const k = Math.min(1, this.pt / 0.22)
      const sc = 2.4 - 1.4 * (1 - Math.pow(1 - k, 3))
      ctx.save(); ctx.translate(W / 2, 290); ctx.scale(sc, sc)
      ctx.fillStyle = this.banner === 'FIGHT!' ? '#ffe14d' : '#fff'; ctx.strokeStyle = this.banner === 'K.O.!' ? '#ff2a2a' : '#ff2e93'; ctx.lineWidth = 9
      ctx.font = 'bold 92px Impact, sans-serif'; ctx.textAlign = 'center'
      ctx.strokeText(this.banner, 0, 0); ctx.fillText(this.banner, 0, 0)
      ctx.restore()
    }
  }

  private drawFx(ctx: CanvasRenderingContext2D, e: Fx) {
    const k = 1 - e.t / 0.25
    ctx.save(); ctx.globalAlpha = 1 - k
    ctx.strokeStyle = e.kind === 'super' ? '#ffe14d' : '#fff'; ctx.lineWidth = e.kind === 'super' ? 10 : 5
    ctx.beginPath()
    if (e.kind === 'super') ctx.arc(e.x, GY - 20, 40 + k * 190, 0, Math.PI * 2)
    else ctx.arc(e.x + e.face * k * 30, e.y, 14 + k * 26, 0, Math.PI * 2)
    ctx.stroke(); ctx.restore()
  }

  private drawSpark(ctx: CanvasRenderingContext2D, s: { x: number; y: number; t: number; big: boolean; blue?: boolean }) {
    const k = 1 - s.t / 0.22, R = (s.big ? 46 : 30) * (0.5 + k)
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(k * 0.6); ctx.globalAlpha = 1 - k * 0.8
    ctx.fillStyle = s.blue ? '#bfe9ff' : '#fff7b0'; ctx.strokeStyle = s.blue ? '#2a8cff' : '#ff8c1a'; ctx.lineWidth = 3
    ctx.beginPath()
    for (let i = 0; i < 16; i++) {
      const r = i % 2 === 0 ? R : R * 0.42, a = (i / 16) * Math.PI * 2
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r)
    }
    ctx.closePath(); ctx.fill(); ctx.stroke()
    ctx.fillStyle = s.blue ? '#2a8cff' : '#ff5a1a'; ctx.beginPath(); ctx.arc(0, 0, R * 0.22, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }

  private drawFighter(ctx: CanvasRenderingContext2D, p: Fighter) {
    const d = p.def, base = GY - p.y, st = styleOf(d.id)
    ctx.fillStyle = 'rgba(0,0,0,0.35)'
    ctx.beginPath(); ctx.ellipse(p.x, GY + 6, 46 - p.y / 8, 10, 0, 0, Math.PI * 2); ctx.fill()

    // pose
    const attacking = p.poseT > 0
    const ended = this.phase === 'roundEnd' || this.phase === 'matchEnd'
    let pose = attacking ? (p.pose === 'kick' ? '-kick' : p.pose === 'punch' ? '-punch' : '-special') : ''
    if (ended && this.roundWinner === p) pose = '-win'
    else if (p.hitT > 0 || (ended && p.hp <= 0)) pose = '-hit'
    const spr = poseSprite(d.id, pose)

    // lunge: forward then back over the attack
    let lunge = 0
    if (attacking) {
      const k = Math.sin(Math.min(1, 1 - p.poseT / 0.42) * Math.PI)
      lunge = p.face * k * (p.pose === 'super' ? 46 : p.pose === 'kick' ? 30 : p.pose === 'grab' ? 26 : 22)
    }
    // bob / walk bounce / jump stretch / landing squash
    const t = this.clock
    let sx = 1, sy = 1, lift = 0
    if (p.y > 0) { sy = 1.07; sx = 0.95 }
    else if (p.land > 0) { const k = p.land / 0.14; sy = 1 - 0.12 * k; sx = 1 + 0.1 * k }
    else if (p.walking) { lift = Math.abs(Math.sin(p.walkPh)) * st.wb }
    else { const b = Math.sin(t * st.bobRate + st.ph); lift = b * st.bob; sy = 1 + b * 0.012 }
    const glow = attacking && (p.pose === 'super' || p.pose === 'grab')
    if (glow) { const k = p.pose === 'super' ? 1.14 : 1.06; sx *= k; sy *= k }

    ctx.save()
    ctx.translate(p.x + lunge, base - lift)
    // KO: rotate to lie on the ground, away from the opponent
    if (p.koRot > 0.01) { ctx.rotate(-p.face * p.koRot * Math.PI / 2); ctx.translate(0, p.koRot * 20) }
    else if (p.stun > 0) ctx.rotate(-p.face * 0.1)
    else if (p.blocking) { ctx.rotate(-p.face * 0.08); ctx.translate(-p.face * 6, 0) }
    ctx.scale(p.face * sx, sy)

    if (spr) {
      const S = SPRITE_H
      ctx.save()
      if (glow) { ctx.shadowColor = p.pose === 'super' ? '#ffe14d' : '#6cf0ff'; ctx.shadowBlur = 40 }
      ctx.drawImage(spr.img, -spr.ax * S, -spr.ay * S, spr.img.width * S, spr.img.height * S)
      ctx.restore()
      if (p.flash > 0) {
        ctx.save(); ctx.globalAlpha = Math.min(1, p.flash / 0.2)
        const ti = tinted(spr.img)
        ctx.drawImage(ti, -spr.ax * S, -spr.ay * S, ti.width * S, ti.height * S)
        ctx.restore()
      }
    } else {
      // legs
      ctx.fillStyle = '#111'; ctx.fillRect(-26, -50, 20, 50); ctx.fillRect(6, -50, 20, 50)
      // body
      ctx.fillStyle = d.color; ctx.beginPath(); ctx.roundRect(-38, -140, 76, 96, 14); ctx.fill()
      ctx.fillStyle = d.color2; ctx.fillRect(-6, -140, 12, 96)
      // arm
      const ext = p.atk > 0 ? 62 : 22
      ctx.fillStyle = d.color; ctx.beginPath(); ctx.roundRect(20, -128, ext, 18, 9); ctx.fill()
      ctx.fillStyle = '#f1c9a5'; ctx.beginPath(); ctx.arc(20 + ext, -119, 11, 0, Math.PI * 2); ctx.fill()
      // big head
      ctx.fillStyle = '#f1c9a5'; ctx.beginPath(); ctx.arc(0, -188, 48, 0, Math.PI * 2); ctx.fill()
      this.drawAccessory(ctx, d.id)
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(14, -192, 10, 0, Math.PI * 2); ctx.arc(-14, -192, 10, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(17, -192, 4, 0, Math.PI * 2); ctx.arc(-11, -192, 4, 0, Math.PI * 2); ctx.fill()
      ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.beginPath()
      if (p.stun > 0) ctx.arc(2, -160, 8, 0, Math.PI * 2); else ctx.arc(2, -168, 14, 0.15 * Math.PI, 0.85 * Math.PI)
      ctx.stroke()
    }
    ctx.restore()
    // name label
    ctx.fillStyle = '#fff'; ctx.font = 'bold 15px sans-serif'; ctx.textAlign = 'center'
    ctx.fillText(d.name, p.x, base - 278)
  }

  private drawAccessory(ctx: CanvasRenderingContext2D, id: string) {
    if (id === 'jen') { ctx.fillStyle = '#ccc'; ctx.beginPath(); ctx.arc(0, -205, 46, Math.PI, 2 * Math.PI); ctx.fill() }
    if (id === 'salt') { ctx.fillStyle = '#c9a77c'; ctx.beginPath(); ctx.arc(0, -210, 44, Math.PI, 2 * Math.PI); ctx.fill() }
    if (id === 'sink') { ctx.fillStyle = '#333'; ctx.beginPath(); ctx.arc(0, -214, 40, Math.PI, 2 * Math.PI); ctx.fill(); ctx.fillStyle = '#999'; ctx.fillRect(30, -150, 22, 14) }
    if (id === 'don') { ctx.fillStyle = '#f2d16b'; ctx.fillRect(-60, -226, 120, 10); ctx.beginPath(); ctx.roundRect(-34, -262, 68, 40, 8); ctx.fill() }
  }

  private drawBubble(ctx: CanvasRenderingContext2D, p: Fighter) {
    const text = p.bubble!.text
    ctx.font = '15px sans-serif'
    const maxW = 230, words = text.split(' '), lines: string[] = []
    let cur = ''
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w } else cur = t }
    lines.push(cur)
    const bw = Math.min(maxW, Math.max(...lines.map(l => ctx.measureText(l).width))) + 20, bh = lines.length * 19 + 14
    const bx = Math.max(6, Math.min(W - bw - 6, p.x - bw / 2)), by = GY - p.y - 295 - bh
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.roundRect(bx, Math.max(60, by), bw, bh, 10); ctx.fill(); ctx.stroke()
    ctx.fillStyle = '#111'; ctx.textAlign = 'left'
    lines.forEach((l, i) => ctx.fillText(l, bx + 10, Math.max(60, by) + 21 + i * 19))
  }

  private drawHud(ctx: CanvasRenderingContext2D) {
    for (let i = 0; i < 2; i++) {
      const p = this.f[i], bw = 380, x = i === 0 ? 20 : W - 20 - bw
      ctx.fillStyle = '#000'; ctx.fillRect(x - 3, 17, bw + 6, 26)
      ctx.fillStyle = '#400'; ctx.fillRect(x, 20, bw, 20)
      const tw = bw * p.trail / 100
      ctx.fillStyle = '#ff2a2a'
      if (i === 0) ctx.fillRect(x, 20, tw, 20); else ctx.fillRect(x + bw - tw, 20, tw, 20)
      const w = bw * p.hp / 100
      ctx.fillStyle = p.hp > 30 ? '#4dff88' : '#ff4d4d'
      if (i === 0) ctx.fillRect(x, 20, w, 20); else ctx.fillRect(x + bw - w, 20, w, 20)
      ctx.fillStyle = '#000'; ctx.fillRect(x, 46, bw, 9)
      const flashOn = Math.floor(this.clock * 6) % 2 === 0
      ctx.fillStyle = p.meter >= 100 ? (flashOn ? '#fff7b0' : '#ffb800') : '#4da6ff'
      const mw = bw * p.meter / 100
      if (i === 0) ctx.fillRect(x, 46, mw, 9); else ctx.fillRect(x + bw - mw, 46, mw, 9)
      ctx.fillStyle = '#fff'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = i === 0 ? 'left' : 'right'
      ctx.fillText(p.def.name, i === 0 ? x : x + bw, 72)
      if (p.meter >= 100 && flashOn) {
        ctx.save(); ctx.fillStyle = '#ffe14d'; ctx.font = 'bold 15px sans-serif'
        ctx.fillText('SUPER READY!', i === 0 ? x + 130 : x + bw - 130, 72); ctx.restore()
      }
      // combo counter
      if (p.combo >= 2 && p.comboT > 0) {
        ctx.save(); ctx.textAlign = i === 0 ? 'left' : 'right'
        const pop = 1 + Math.min(0.35, p.comboT > 1.15 ? (1.3 - p.comboT) * 2 : 0)
        ctx.translate(i === 0 ? 30 : W - 30, 125); ctx.scale(pop, pop)
        ctx.font = 'bold 30px sans-serif'; ctx.lineWidth = 6; ctx.strokeStyle = '#000'; ctx.fillStyle = '#ffe14d'
        const txt = `${p.combo} HIT COMBO!`
        ctx.strokeText(txt, 0, 0); ctx.fillText(txt, 0, 0)
        ctx.restore()
      }
      for (let k = 0; k < 2; k++) {
        ctx.fillStyle = k < p.wins ? '#ffe14d' : '#555'
        ctx.beginPath(); ctx.arc(i === 0 ? x + bw - 12 - k * 20 : x + 12 + k * 20, 82, 7, 0, Math.PI * 2); ctx.fill()
      }
    }
    ctx.fillStyle = '#fff'; ctx.font = 'bold 36px sans-serif'; ctx.textAlign = 'center'
    ctx.fillText(String(Math.ceil(this.timer)), W / 2, 50)
  }
}

// ---------------- CPU ----------------
export class Cpu {
  t = 0; inp = emptyInput(); holdL = false; holdR = false
  blockT = 0; comboQ: MoveKey[] = []
  think(dt: number, me: Fighter0, opp: Fighter0): Input {
    this.t -= dt
    this.blockT -= dt
    const pressed: MoveKey[] = []
    let jump = false
    const dx = opp.x - me.x, dist = Math.abs(dx)
    // react to an incoming attack by blocking sometimes
    if (opp.poseT > 0.15 && dist < 170 && this.blockT <= 0 && Math.random() < 0.035) this.blockT = 0.45 + Math.random() * 0.3
    const blocking = this.blockT > 0
    if (this.t <= 0) {
      this.t = 0.12 + Math.random() * 0.12
      this.holdL = this.holdR = false
      if (!blocking) {
        if (dist > 105) { if (dx > 0) this.holdR = true; else this.holdL = true }
        else if (dist < 55 && Math.random() < 0.4) { if (dx > 0) this.holdL = true; else this.holdR = true }
      }
      if (this.comboQ.length) pressed.push(this.comboQ.shift()!)
      else {
        const r = Math.random()
        if (me.meter >= 100 && dist < 170 && r < 0.6) pressed.push('super')
        else if (dist < 80 && r < 0.3) pressed.push('grab')
        else if (dist < 120 && r < 0.45) { pressed.push('punch'); if (Math.random() < 0.6) this.comboQ = Math.random() < 0.5 ? ['punch', 'kick'] : ['punch'] }
        else if (dist < 115 && r < 0.6) pressed.push('kick')
        else if (dist < 95 && r < 0.75) pressed.push('punch')
      }
      jump = Math.random() < 0.04
    }
    return { left: this.holdL, right: this.holdR, jump, pressed, block: blocking }
  }
}
type Fighter0 = { x: number; meter: number; poseT: number }
export type { Fighter }
