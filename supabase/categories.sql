-- Category management (v2). Run once in Supabase Dashboard → SQL Editor.
-- Creates hw_categories: the user's editable list of transaction categories
-- plus keyword rules used to auto-classify statement imports.
-- Re-runnable: safe on a fresh project or an existing install.

create table if not exists public.hw_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  keywords text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);

alter table public.hw_categories enable row level security;

drop policy if exists "owner manages categories" on public.hw_categories;
create policy "owner manages categories" on public.hw_categories
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists hw_categories_user_idx on public.hw_categories(user_id);