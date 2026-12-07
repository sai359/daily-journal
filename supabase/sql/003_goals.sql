create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  area text not null default 'other' check (area in ('health','career','investments','mental-health','emotional-support','family','spirituality','other')),
  title text not null check (char_length(title) between 1 and 200),
  why text check (char_length(why) <= 2000),
  measure text check (char_length(measure) <= 500),
  status text not null default 'not_started' check (status in ('not_started','in_progress','done','dropped')),
  progress int not null default 0 check (progress between 0 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index goals_user_year_idx on public.goals (user_id, year);
alter table public.goals enable row level security;
create policy own_rows on public.goals for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.goals from anon;
grant select, insert, update, delete on public.goals to authenticated;
