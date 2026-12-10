import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { FIGHTERS, FighterDef, byId, DISCLAIMER, MoveKey } from './fighters'
import { Match, Cpu, Input, emptyInput, loadSprites, W, H, MatchResult } from './game'
import { insertScore, castVote, myVote, ensureAuth } from './supa'
import { Banner, CheerButtons, CheerOverlay, Leaderboard, VoteChart } from './Widgets'

type Mode = 'cpu' | 'pvp'
type Screen = 'menu' | 'select' | 'fight' | 'result'

function useQR() {
  const [src, setSrc] = useState('')
  useEffect(() => { QRCode.toDataURL(window.location.origin + '/vote', { width: 180, margin: 1 }).then(setSrc) }, [])
  return src
}

function VotePage() {
  const [mine, setMine] = useState(myVote())
  useEffect(() => { ensureAuth() }, [])
  return (
    <div className="page">
      <Banner />
      <h1>Vote your favourite Titan</h1>
      <div className="votegrid">
        {FIGHTERS.map(f => (
          <button key={f.id} className={'votebtn' + (mine === f.id ? ' sel' : '')} style={{ borderColor: f.color2 }}
            onClick={() => { castVote(f.id); setMine(f.id) }}>
            <b>{f.name}</b><small>{f.hint}</small>
          </button>
        ))}
      </div>
      <VoteChart />
      <h3>Cheer the fights</h3>
      <CheerButtons />
      <p className="dim small">{DISCLAIMER}</p>
      <CheerOverlay />
    </div>
  )
}

function Card({ f, onClick, tag }: { f: FighterDef; onClick: () => void; tag?: string }) {
  return (
    <button className="card" onClick={onClick} style={{ borderColor: f.color2 }}>
      <div className="swatch" style={{ background: f.color, borderColor: f.color2 }}>{f.name[0]}</div>
      <b>{f.name}</b>
      <small>{f.hint}</small>
      <ul>
        <li>Punch: {f.moves.punch.name}</li>
        <li>Kick: {f.moves.kick.name}</li>
        <li>Grab: {f.moves.grab.name}</li>
        <li>Super: {f.moves.super.name}</li>
      </ul>
      <small>Weakness: {f.weakness}</small>
      {tag && <em>{tag}</em>}
    </button>
  )
}

const P1K: Record<string, MoveKey> = { KeyF: 'punch', KeyG: 'kick', KeyH: 'grab', KeyT: 'super' }
const P2K: Record<string, MoveKey> = { KeyJ: 'punch', KeyK: 'kick', KeyL: 'grab', KeyI: 'super' }

function Fight({ a, b, mode, onEnd }: { a: FighterDef; b: FighterDef; mode: Mode; onEnd: (r: MatchResult) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    loadSprites(FIGHTERS.map(f => f.id))
    const ctx = ref.current!.getContext('2d')!
    const match = new Match(a, b, onEnd)
    const held = new Set<string>()
    const q: [MoveKey[], MoveKey[]] = [[], []]
    const kd = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault()
      if (e.repeat) return
      held.add(e.code)
      if (P1K[e.code]) q[0].push(P1K[e.code])
      if (mode === 'pvp' && P2K[e.code]) q[1].push(P2K[e.code])
    }
    const ku = (e: KeyboardEvent) => { held.delete(e.code) }
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku)
    const cpu = new Cpu()
    let last = performance.now(), raf = 0
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now
      const i1: Input = { left: held.has('KeyA'), right: held.has('KeyD'), jump: held.has('KeyW'), block: held.has('KeyS'), pressed: q[0].splice(0) }
      let i2: Input
      if (mode === 'cpu') i2 = match.phase === 'fight' ? cpu.think(dt, match.f[1], match.f[0]) : emptyInput()
      else i2 = { left: held.has('ArrowLeft'), right: held.has('ArrowRight'), jump: held.has('ArrowUp'), block: held.has('ArrowDown'), pressed: q[1].splice(0) }
      match.update(dt, [i1, i2])
      match.draw(ctx)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku) }
  }, [])
  return (
    <div>
      <canvas ref={ref} width={W} height={H} className="game" />
      <p className="dim small">P1: A/D move (double-tap to dash), W jump, S block, F punch, G kick, H grab, T super (when meter is full). {mode === 'pvp' ? 'P2: arrows move (double-tap to dash) and jump, Down block, J punch, K kick, L grab, I super.' : 'P2 is the CPU.'} Grabs and supers break block.</p>
    </div>
  )
}

export default function App() {
  return window.location.pathname.startsWith('/vote') ? <VotePage /> : <Game />
}

function Game() {
  const [screen, setScreen] = useState<Screen>('menu')
  const [mode, setMode] = useState<Mode>('cpu')
  const [pick, setPick] = useState<FighterDef[]>([])
  const [res, setRes] = useState<{ r: MatchResult; score: number } | null>(null)
  const [name, setName] = useState(localStorage.getItem('tt_name') || '')
  const [lbKey, setLbKey] = useState(0)
  const [fightKey, setFightKey] = useState(0)
  const qr = useQR()
  useEffect(() => { ensureAuth() }, [])

  const start = (m: Mode) => { setMode(m); setPick([]); setScreen('select') }
  const choose = (f: FighterDef) => {
    const np = [...pick, f]
    if (mode === 'cpu' && np.length === 1) {
      const others = FIGHTERS.filter(x => x.id !== f.id)
      np.push(others[Math.floor(Math.random() * others.length)])
    }
    setPick(np)
    if (np.length === 2) { setFightKey(k => k + 1); setScreen('fight') }
  }
  const ended = (r: MatchResult) => {
    const score = 100 * r.wins[r.winnerIdx] + r.hpSum[r.winnerIdx]
    const w = byId(r.winnerIdx === 0 ? r.p1 : r.p2), l = byId(r.winnerIdx === 0 ? r.p2 : r.p1)
    const pn = name.trim() || 'Anon'
    if (mode === 'pvp' || r.winnerIdx === 0) insertScore({ player_name: pn, winner: w.name, loser: l.name, mode, score }).then(() => setLbKey(k => k + 1))
    setTimeout(() => { setRes({ r, score }); setScreen('result') }, 600)
  }

  return (
    <div className="page">
      <Banner />
      <CheerOverlay />
      {screen === 'menu' && (
        <>
          <h1>TECH TITANS: RAGE QUIT</h1>
          <p className="sub">Tech bosses. Their famous moments. Best of 3.</p>
          <input className="nm" placeholder="Your name (for the leaderboard)" value={name} maxLength={16}
            onChange={e => { setName(e.target.value); localStorage.setItem('tt_name', e.target.value) }} />
          <div className="row">
            <button className="big" onClick={() => start('cpu')}>1 Player vs CPU</button>
            <button className="big alt" onClick={() => start('pvp')}>2 Players</button>
          </div>
          <div className="cols">
            <div><h3>Vote your favourite Titan (live)</h3><VoteChart /></div>
            <Leaderboard refreshKey={lbKey} />
            <div className="qr">{qr && <img src={qr} width={150} height={150} alt="vote QR" />}<div className="dim small">Scan to vote and cheer</div></div>
          </div>
          <CheerButtons />
          <p className="dim small">{DISCLAIMER}</p>
        </>
      )}
      {screen === 'select' && (
        <>
          <h2>{mode === 'cpu' ? 'Pick your Titan' : pick.length === 0 ? 'Player 1: pick your Titan' : 'Player 2: pick your Titan'}</h2>
          <div className="cards">{FIGHTERS.map(f => <Card key={f.id} f={f} onClick={() => choose(f)} />)}</div>
          <button onClick={() => setScreen('menu')}>Back</button>
        </>
      )}
      {screen === 'fight' && <><Fight key={fightKey} a={pick[0]} b={pick[1]} mode={mode} onEnd={ended} /><CheerButtons /></>}
      {screen === 'result' && res && (() => {
        const w = byId(res.r.winnerIdx === 0 ? res.r.p1 : res.r.p2), l = byId(res.r.winnerIdx === 0 ? res.r.p2 : res.r.p1)
        return (
          <>
            <h1>{w.name} WINS</h1>
            <img className="winimg" src={`/fighters/${w.id}-win.png`} alt={w.name}
              onError={e => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = `/fighters/${w.id}.png` } else el.style.display = 'none' }} />
            <p className="quote">"{w.win}"</p>
            <p className="dim">{l.name}: "{l.ko}"</p>
            <p>Rounds {res.r.wins[0]} to {res.r.wins[1]}. Score {res.score}.</p>
            <div className="row">
              <button className="big" onClick={() => { setPick([byId(res.r.p1), byId(res.r.p2)]); setFightKey(k => k + 1); setScreen('fight') }}>Rematch</button>
              <button className="big alt" onClick={() => setScreen('menu')}>Menu</button>
            </div>
            <div className="cols"><div><h3>Vote your favourite Titan</h3><VoteChart /></div><Leaderboard refreshKey={lbKey} /></div>
            <CheerButtons />
            <p className="dim small">{DISCLAIMER}</p>
          </>
        )
      })()}
    </div>
  )
}
