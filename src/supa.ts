import { createClient, SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
export const hasSupabase = !!(url && key)
export const sb: SupabaseClient | null = hasSupabase ? createClient(url!, key!) : null

let authP: Promise<string | null> | null = null
export function ensureAuth(): Promise<string | null> {
  if (!sb) return Promise.resolve(null)
  if (!authP) {
    authP = (async () => {
      try {
        const { data: { session } } = await sb.auth.getSession()
        if (session) return session.user.id
        const { data, error } = await sb.auth.signInAnonymously()
        if (error) { console.warn('anon auth failed', error.message); return null }
        return data.user?.id ?? null
      } catch (e) { console.warn(e); return null }
    })()
  }
  return authP
}

export type Votes = Record<string, number>
export interface ScoreRow { player_name: string | null; winner: string; loser: string; mode: string | null; score: number }

// ---------- votes ----------
const LS_V = 'tt_votes', LS_MY = 'tt_myvote'
const localListeners = new Set<() => void>()
function localVotes(): Votes { try { return JSON.parse(localStorage.getItem(LS_V) || '{}') } catch { return {} } }

export function myVote(): string | null { return localStorage.getItem(LS_MY) }

export async function getVotes(): Promise<Votes> {
  if (!sb) return localVotes()
  const { data, error } = await sb.from('votes').select('fighter_id')
  if (error) { console.warn(error.message); return {} }
  const out: Votes = {}
  for (const r of data || []) out[r.fighter_id] = (out[r.fighter_id] || 0) + 1
  return out
}

export async function castVote(fighterId: string) {
  const prev = myVote()
  localStorage.setItem(LS_MY, fighterId)
  if (!sb) {
    const v = localVotes()
    if (prev) v[prev] = Math.max(0, (v[prev] || 0) - 1)
    v[fighterId] = (v[fighterId] || 0) + 1
    localStorage.setItem(LS_V, JSON.stringify(v))
    localListeners.forEach(f => f())
    return
  }
  const uid = await ensureAuth()
  if (!uid) return
  const { error } = await sb.from('votes').upsert({ user_id: uid, fighter_id: fighterId }, { onConflict: 'user_id' })
  if (error) console.warn(error.message)
}

export function subscribeVotes(cb: (v: Votes) => void): () => void {
  const refresh = () => { getVotes().then(cb) }
  refresh()
  if (!sb) { localListeners.add(refresh); return () => { localListeners.delete(refresh) } }
  ensureAuth().then(refresh)
  const ch = sb.channel('votes-live-' + Math.random().toString(36).slice(2))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'votes' }, refresh)
    .subscribe()
  const poll = setInterval(refresh, 6000)
  return () => { clearInterval(poll); sb.removeChannel(ch) }
}

// ---------- scores ----------
export async function insertScore(row: ScoreRow) {
  if (!sb) {
    const all = JSON.parse(localStorage.getItem('tt_scores') || '[]'); all.push(row)
    localStorage.setItem('tt_scores', JSON.stringify(all.slice(-50))); return
  }
  const uid = await ensureAuth()
  if (!uid) return
  const { error } = await sb.from('scores').insert({ ...row, user_id: uid })
  if (error) console.warn(error.message)
}

export async function getLeaderboard(): Promise<ScoreRow[]> {
  if (!sb) {
    const all: ScoreRow[] = JSON.parse(localStorage.getItem('tt_scores') || '[]')
    return all.sort((a, b) => b.score - a.score).slice(0, 6)
  }
  const { data, error } = await sb.from('scores').select('player_name,winner,loser,mode,score').order('score', { ascending: false }).limit(6)
  if (error) { console.warn(error.message); return [] }
  return data as ScoreRow[]
}

// ---------- cheers (Broadcast) ----------
const cheerListeners = new Set<(emoji: string) => void>()
let cheerCh: ReturnType<NonNullable<typeof sb>['channel']> | null = null
function initCheers() {
  if (!sb || cheerCh) return
  cheerCh = sb.channel('cheers', { config: { broadcast: { self: true } } })
    .on('broadcast', { event: 'cheer' }, ({ payload }) => cheerListeners.forEach(f => f(String(payload?.emoji || '🔥'))))
    .subscribe()
}
export function onCheer(cb: (e: string) => void): () => void {
  cheerListeners.add(cb); initCheers()
  return () => { cheerListeners.delete(cb) }
}
export function sendCheer(emoji: string) {
  if (!sb) { cheerListeners.forEach(f => f(emoji)); return }
  initCheers()
  cheerCh?.send({ type: 'broadcast', event: 'cheer', payload: { emoji } })
}
