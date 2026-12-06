create table public.summaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  period_days int not null default 30,
  content text not null,
  model text,
  created_at timestamptz not null default now()
);
create index summaries_user_created_idx on public.summaries (user_id, created_at desc);
alter table public.summaries enable row level security;
create policy own_rows on public.summaries for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.summaries from anon;
grant select, insert, delete on public.summaries to authenticated;
