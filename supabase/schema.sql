-- SILICON SMACKDOWN schema. Idempotent: safe to run repeatedly in the SQL editor.

create table if not exists public.fights (
  id bigserial primary key,
  created_at timestamptz default now(),
  winner text not null,
  loser text not null,
  finisher text,
  perfect boolean default false,
  arena text
);

alter table public.fights enable row level security;

-- Anonymous sign-ins get role "authenticated", plain anon key gets "anon": allow both.
drop policy if exists "anon can insert fights" on public.fights;
drop policy if exists "anon can read fights" on public.fights;
create policy "anon can insert fights" on public.fights for insert to anon, authenticated with check (true);
create policy "anon can read fights"   on public.fights for select to anon, authenticated using (true);

create or replace view public.power_rankings as
  select winner, count(*) as wins
  from public.fights
  group by winner
  order by wins desc;

grant select on public.power_rankings to anon, authenticated;

-- Optional crowd analytics (written sparingly by phones, e.g. on LEAK A SCANDAL)
create table if not exists public.crowd_votes (
  id bigserial primary key,
  created_at timestamptz default now(),
  arena text,
  side int check (side in (1, 2)),
  kind text
);

alter table public.crowd_votes enable row level security;

drop policy if exists "anon can insert crowd_votes" on public.crowd_votes;
drop policy if exists "anon can read crowd_votes" on public.crowd_votes;
create policy "anon can insert crowd_votes" on public.crowd_votes for insert to anon, authenticated with check (true);
create policy "anon can read crowd_votes"   on public.crowd_votes for select to anon, authenticated using (true);

-- Realtime for the live fights feed (guarded: ALTER PUBLICATION ADD fails if already added)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'fights'
  ) then
    alter publication supabase_realtime add table public.fights;
  end if;
end $$;
