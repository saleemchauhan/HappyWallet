-- Run once in Supabase Dashboard → SQL Editor. Every row is private to its owner.
create type public.verification_status as enum ('draft', 'verified', 'archived');
create type public.transaction_kind as enum ('income', 'expense', 'bill', 'transfer');

create table public.accounts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null, institution text, balance numeric(14,2) not null check (balance >= 0), currency char(3) not null default 'EUR', annual_interest_rate numeric(6,4) check (annual_interest_rate >= 0), rate_type text check (rate_type in ('variable','fixed')), verification_status public.verification_status not null default 'draft', evidence_url text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.investments (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null, isin text, market text check (market in ('UK','NL','Other')), current_value numeric(14,2) not null check (current_value >= 0), currency char(3) not null default 'EUR', quantity numeric(18,6), average_cost numeric(14,4), account_type text, verification_status public.verification_status not null default 'draft', evidence_url text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.transactions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null, amount numeric(14,2) not null check (amount >= 0), currency char(3) not null default 'EUR', transaction_type public.transaction_kind not null, category text not null, occurred_on date not null, frequency text, verification_status public.verification_status not null default 'draft', evidence_url text, notes text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.recommendation_evidence (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  title text not null, source_url text not null, source_published_at timestamptz, checked_at timestamptz not null default now(), notes text
);
alter table public.accounts enable row level security; alter table public.investments enable row level security; alter table public.transactions enable row level security; alter table public.recommendation_evidence enable row level security;
create policy "owner manages accounts" on public.accounts for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "owner manages investments" on public.investments for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "owner manages transactions" on public.transactions for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "owner manages evidence" on public.recommendation_evidence for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index accounts_user_idx on public.accounts(user_id); create index investments_user_idx on public.investments(user_id); create index transactions_user_date_idx on public.transactions(user_id, occurred_on desc);
