import { useEffect, useRef, useState } from 'react'
import { FIGHTERS } from './fighters'
import { subscribeVotes, onCheer, sendCheer, getLeaderboard, ScoreRow, hasSupabase, Votes } from './supa'

export function VoteChart() {
  const [v, setV] = useState<Votes>({})
  useEffect(() => subscribeVotes(setV), [])
  const max = Math.max(1, ...FIGHTERS.map(f => v[f.id] || 0))
  return (
    <div className="chart">
      {FIGHTERS.map(f => (
        <div className="bar" key={f.id}>
          <span className="bl">{f.name}</span>
          <div className="track"><div className="fill" style={{ width: `${((v[f.id] || 0) / max) * 100}%`, background: f.color2 }} /></div>
          <span className="bn">{v[f.id] || 0}</span>
        </div>
      ))}
    </div>
  )
}

const EMOJIS = ['🔥', '🍕', '🍅', '👏', '💀', '🚀']
export function CheerButtons() {
  return <div className="cheers">{EMOJIS.map(e => <button key={e} onClick={() => sendCheer(e)}>{e}</button>)}</div>
}

export function CheerOverlay() {
  const [items, setItems] = useState<{ id: number; e: string; x: number }[]>([])
  const id = useRef(0)
  useEffect(() => onCheer(e => {
    const n = ++id.current
    setItems(a => [...a.slice(-40), { id: n, e, x: 5 + Math.random() * 90 }])
    setTimeout(() => setItems(a => a.filter(i => i.id !== n)), 3200)
  }), [])
  return <div className="overlay">{items.map(i => <span key={i.id} className="float" style={{ left: `${i.x}%` }}>{i.e}</span>)}</div>
}

export function Banner() {
  return hasSupabase ? null : <div className="banner">Local mode: Supabase not configured. Votes and cheers stay on this device.</div>
}

export function Leaderboard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [rows, setRows] = useState<ScoreRow[]>([])
  useEffect(() => { getLeaderboard().then(setRows) }, [refreshKey])
  return (
    <div className="lb">
      <h3>Leaderboard</h3>
      {rows.length === 0 && <div className="dim">No fights yet. Be first.</div>}
      {rows.map((r, i) => <div key={i} className="lbrow"><b>{i + 1}.</b> {r.player_name || 'Anon'} <span className="dim">({r.winner} beat {r.loser})</span><b className="sc">{r.score}</b></div>)}
    </div>
  )
}
