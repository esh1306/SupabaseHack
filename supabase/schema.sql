-- Tech Titans: Rage Quit. Run in Supabase SQL editor.
-- Also enable: Authentication > Sign In / Providers > Anonymous sign-ins.

create table if not exists public.scores (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid(),
  player_name text,
  winner text not null,
  loser text not null,
  mode text,
  score int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.votes (
  user_id uuid primary key default auth.uid(),
  fighter_id text not null,
  created_at timestamptz not null default now()
);

alter table public.scores enable row level security;
alter table public.votes enable row level security;

drop policy if exists "scores select" on public.scores;
drop policy if exists "scores insert" on public.scores;
drop policy if exists "votes select" on public.votes;
drop policy if exists "votes insert" on public.votes;
drop policy if exists "votes update" on public.votes;

create policy "scores select" on public.scores for select to anon, authenticated using (true);
create policy "scores insert" on public.scores for insert to authenticated with check (auth.uid() = user_id);
create policy "votes select" on public.votes for select to anon, authenticated using (true);
create policy "votes insert" on public.votes for insert to authenticated with check (auth.uid() = user_id);
create policy "votes update" on public.votes for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Realtime for the live vote chart
alter publication supabase_realtime add table public.votes;
