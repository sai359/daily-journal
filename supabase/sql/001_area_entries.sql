create table public.area_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  area text not null check (area in ('health','career','investments','mental-health','emotional-support','family','spirituality')),
  body text not null check (char_length(body) between 1 and 20000),
  created_at timestamptz not null default now()
);
create index area_entries_user_area_idx on public.area_entries (user_id, area, created_at desc);
alter table public.area_entries enable row level security;
create policy own_rows on public.area_entries for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.area_entries from anon;
grant select, insert, delete on public.area_entries to authenticated;
