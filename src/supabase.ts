import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null =
  url && key ? createClient(url, key) : null;

if (supabase) {
  supabase.auth.signInAnonymously().catch(() => { /* fine offline/denied */ });
}

/**
 * Phone -> projector payload on channel `arena:CODE`, broadcast event 'crowd'.
 * 'leak' (LEAK A SCANDAL, 10s phone-side cooldown) is new; consumers may ignore it.
 */
export type CrowdEventType = 'cheer' | 'tomato' | 'short' | 'leak';
export interface CrowdEvent { type: CrowdEventType; side: 1 | 2; name?: string }
export interface ArenaState { type: 'state'; p1: string; p2: string; hp1: number; hp2: number }

export class Arena {
  code = '';
  channel: ReturnType<SupabaseClient['channel']> | null = null;
  presence = 0;
  onCrowd: ((e: CrowdEvent) => void) | null = null;

  async create(): Promise<string | null> {
    if (!supabase) return null;
    this.code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)]).join('');
    const ch = supabase.channel(`arena:${this.code}`, { config: { presence: { key: 'projector' } } });
    ch.on('broadcast', { event: 'crowd' }, ({ payload }) => { this.onCrowd?.(payload as CrowdEvent); });
    ch.on('presence', { event: 'sync' }, () => {
      this.presence = Object.keys(ch.presenceState()).length;
    });
    await new Promise<void>((res) => {
      const t = setTimeout(res, 6000); // don't block the game forever
      ch.subscribe((status) => { if (status === 'SUBSCRIBED') { clearTimeout(t); res(); } });
    });
    await ch.track({ role: 'projector' }).catch(() => {});
    this.channel = ch;
    return this.code;
  }

  sendState(s: Omit<ArenaState, 'type'>) {
    this.channel?.send({ type: 'broadcast', event: 'state', payload: { type: 'state', ...s } });
  }
  destroy() { if (this.channel && supabase) supabase.removeChannel(this.channel); this.channel = null; }
}

export async function joinCrowd(code: string, cb: {
  onState: (s: ArenaState) => void;
  /** total presences on the channel (projector included) */
  onPresence: (n: number) => void;
  /** optional: other phones' crowd events (so phones can show a live feed) */
  onCrowd?: (e: CrowdEvent) => void;
  /** optional: called when the channel status changes */
  onStatus?: (status: string) => void;
}, nick?: string): Promise<{ send: (e: CrowdEvent) => void; setNick: (n: string) => void; leave: () => void } | null> {
  if (!supabase) return null;
  const sb = supabase;
  const ch = sb.channel(`arena:${code}`, { config: { presence: { key: `phone-${Math.random().toString(36).slice(2, 8)}` } } });
  ch.on('broadcast', { event: 'state' }, ({ payload }) => cb.onState(payload as ArenaState));
  ch.on('broadcast', { event: 'crowd' }, ({ payload }) => cb.onCrowd?.(payload as CrowdEvent));
  ch.on('presence', { event: 'sync' }, () => cb.onPresence(Object.keys(ch.presenceState()).length));
  let name = nick ?? '';
  const ok = await new Promise<boolean>((res) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; res(false); } }, 8000);
    ch.subscribe((status) => {
      cb.onStatus?.(status);
      if (!done && status === 'SUBSCRIBED') { done = true; clearTimeout(t); res(true); }
      else if (!done && (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED')) { done = true; clearTimeout(t); res(false); }
    });
  });
  if (!ok) { sb.removeChannel(ch); return null; }
  await ch.track({ role: 'phone', name }).catch(() => {});
  return {
    send: (e) => { ch.send({ type: 'broadcast', event: 'crowd', payload: e }).catch(() => {}); },
    setNick: (n) => { name = n; ch.track({ role: 'phone', name }).catch(() => {}); },
    leave: () => { sb.removeChannel(ch); },
  };
}

/** Optional analytics row (table crowd_votes). Cheap: call sparingly (e.g. per leak). */
export async function logCrowdVote(row: { arena: string; side: 1 | 2; kind: CrowdEventType }) {
  if (!supabase) return;
  try { await supabase.from('crowd_votes').insert(row); } catch { /* offline / table missing */ }
}

export async function recordFight(row: { winner: string; loser: string; finisher: string; perfect: boolean; arena: string }) {
  if (!supabase) return;
  try { await supabase.from('fights').insert(row); } catch { /* offline */ }
}

export async function fetchRankings(): Promise<{ name: string; wins: number }[]> {
  if (!supabase) return [];
  try {
    const { data } = await supabase.from('power_rankings').select('*').limit(10);
    if (data) return data.map((r: any) => ({ name: r.winner ?? r.name, wins: r.wins }));
  } catch { /* fall through */ }
  try {
    const { data } = await supabase.from('fights').select('winner').limit(1000);
    if (!data) return [];
    const m = new Map<string, number>();
    for (const r of data) m.set(r.winner, (m.get(r.winner) ?? 0) + 1);
    return [...m.entries()].map(([name, wins]) => ({ name, wins })).sort((a, b) => b.wins - a.wins).slice(0, 10);
  } catch { return []; }
}

export function subscribeFights(onInsert: (row: any) => void) {
  if (!supabase) return;
  supabase.channel('fights-feed')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'fights' }, (p) => onInsert(p.new))
    .subscribe();
}

// ─────────────────────────────────────────────────────────────────────────────
// Online 1v1 (NOT wired into the game yet). Host-authoritative:
//  - guest -> host:  event 'input' { f: frame, pads: [[frame, pad], ...last 3 frames] }
//  - host  -> guest: event 'state' { t: ms, s: snapshot }  (call ~20Hz)
//  - presence: { role: 'host' | 'guest' }
// Channel name: `duel:CODE`.
// ─────────────────────────────────────────────────────────────────────────────
export type PeerEvent = { kind: 'join' | 'leave'; role: 'host' | 'guest'; count: number };
type Pad = Record<string, unknown>;

export class OnlineRoom {
  readonly code: string;
  readonly role: 'host' | 'guest';
  private ch: ReturnType<SupabaseClient['channel']> | null = null;
  private inputCbs: ((frame: number, pad: Pad) => void)[] = [];
  private stateCbs: ((snapshot: any, t: number) => void)[] = [];
  private peerCbs: ((e: PeerEvent) => void)[] = [];
  private history: [number, Pad][] = [];
  private lastInputFrame = -1;
  private lastStateT = 0;

  private constructor(code: string, role: 'host' | 'guest') { this.code = code; this.role = role; }

  static makeCode() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from({ length: 5 }, () => A[Math.floor(Math.random() * A.length)]).join('');
  }

  /** Create a room as host. Rejects if Supabase is not configured / unreachable. */
  static async host(): Promise<{ code: string; room: OnlineRoom }> {
    const room = new OnlineRoom(OnlineRoom.makeCode(), 'host');
    await room.connect();
    return { code: room.code, room };
  }

  static async join(code: string): Promise<OnlineRoom> {
    const room = new OnlineRoom(code.trim().toUpperCase(), 'guest');
    await room.connect();
    return room;
  }

  private async connect() {
    if (!supabase) throw new Error('Supabase not configured');
    const ch = supabase.channel(`duel:${this.code}`, {
      config: { broadcast: { self: false, ack: false }, presence: { key: `${this.role}-${Math.random().toString(36).slice(2, 7)}` } },
    });
    ch.on('broadcast', { event: 'input' }, ({ payload }) => {
      if (this.role !== 'host') return;
      const p = payload as { f: number; pads: [number, Pad][] };
      // redundancy: replay any frames we haven't seen yet, in order
      for (const [f, pad] of [...(p.pads ?? [])].sort((a, b) => a[0] - b[0])) {
        if (f > this.lastInputFrame) { this.lastInputFrame = f; this.inputCbs.forEach(cb => cb(f, pad)); }
      }
    });
    ch.on('broadcast', { event: 'state' }, ({ payload }) => {
      if (this.role !== 'guest') return;
      const p = payload as { t: number; s: any };
      if (p.t < this.lastStateT) return; // drop out-of-order snapshots
      this.lastStateT = p.t;
      this.stateCbs.forEach(cb => cb(p.s, p.t));
    });
    const emitPeer = (kind: 'join' | 'leave', metas: any[]) => {
      const count = Object.keys(ch.presenceState()).length;
      for (const m of metas ?? []) {
        const role = (m?.role === 'host' ? 'host' : 'guest') as 'host' | 'guest';
        if (role === this.role) continue; // only report the other side
        this.peerCbs.forEach(cb => cb({ kind, role, count }));
      }
    };
    ch.on('presence', { event: 'join' }, ({ newPresences }) => emitPeer('join', newPresences));
    ch.on('presence', { event: 'leave' }, ({ leftPresences }) => emitPeer('leave', leftPresences));
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('Realtime subscribe timeout')), 10000);
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') { clearTimeout(t); res(); }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(t); rej(new Error(status)); }
      });
    });
    await ch.track({ role: this.role });
    this.ch = ch;
  }

  /** Guest: send local pad for a frame; last 3 frames are bundled for loss resilience. */
  sendInput(frame: number, pad: object) {
    this.history.push([frame, pad as Pad]);
    if (this.history.length > 3) this.history.shift();
    this.ch?.send({ type: 'broadcast', event: 'input', payload: { f: frame, pads: this.history } }).catch(() => {});
  }
  /** Host: receive guest inputs (deduped, in frame order). */
  onInput(cb: (frame: number, pad: any) => void) { this.inputCbs.push(cb); return () => { this.inputCbs = this.inputCbs.filter(c => c !== cb); }; }
  /** Host: send authoritative snapshot (~20Hz). */
  sendState(snapshot: object) {
    this.ch?.send({ type: 'broadcast', event: 'state', payload: { t: Date.now(), s: snapshot } }).catch(() => {});
  }
  /** Guest: receive snapshots (out-of-order ones dropped). */
  onState(cb: (snapshot: any, t: number) => void) { this.stateCbs.push(cb); return () => { this.stateCbs = this.stateCbs.filter(c => c !== cb); }; }
  /** Other side joined / left (presence). */
  onPeer(cb: (e: PeerEvent) => void) { this.peerCbs.push(cb); return () => { this.peerCbs = this.peerCbs.filter(c => c !== cb); }; }
  close() {
    if (this.ch && supabase) { this.ch.untrack().catch(() => {}); supabase.removeChannel(this.ch); }
    this.ch = null; this.inputCbs = []; this.stateCbs = []; this.peerCbs = [];
  }
}
