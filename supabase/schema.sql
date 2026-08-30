-- Happy Wallet v1 schema. Run once in Supabase Dashboard → SQL Editor.
-- Re-runnable: safe to run on a fresh project or on an existing v0 install.
-- Every row is private to its owner; RLS policies enforce that.

-- ensure enums exist (PostgreSQL has no CREATE TYPE IF NOT EXISTS)
do $$ begin create type public.verification_status as enum ('draft','verified','archived'); exception when duplicate_object then null; end $$;
do $$ begin create type public.transaction_kind as enum ('income','expense','bill','transfer'); exception when duplicate_object then null; end $$;
do $$ begin create type public.recurring_kind as enum ('direct_debit','standing_order','planned_payment','salary'); exception when duplicate_object then null; end $$;
do $$ begin create type public.recurring_frequency as enum ('weekly','monthly','yearly','custom'); exception when duplicate_object then null; end $$;
do $$ begin create type public.interest_frequency as enum ('daily','weekly','monthly','yearly'); exception when duplicate_object then null; end $$;
alter type public.interest_frequency add value if not exists 'weekly';

-- ---------------------------------------------------------------------------
-- accounts
-- ---------------------------------------------------------------------------
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  institution text,
  balance numeric(14,2) not null default 0 check (balance >= 0),
  country text not null default 'NL' check (country in ('NL','UK','Other')),
  currency char(3) not null default 'EUR' check (currency in ('EUR','GBP','USD')),
  annual_interest_rate numeric(6,4) check (annual_interest_rate >= 0),
  rate_type text check (rate_type in ('variable','fixed')),
  interest_payout_frequency public.interest_frequency,
  verification_status public.verification_status not null default 'draft',
  evidence_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- upgrade path for the v0 table (column may already be missing)
alter table public.accounts add column if not exists country text not null default 'NL';
alter table public.accounts add column if not exists interest_payout_frequency public.interest_frequency;

-- ---------------------------------------------------------------------------
-- investments (general investments and pensions; account_type distinguishes)
-- ---------------------------------------------------------------------------
create table if not exists public.investments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  provider text,
  isin text,
  market text check (market in ('UK','NL','Other')),
  current_value numeric(14,2) not null check (current_value >= 0),
  currency char(3) not null default 'EUR' check (currency in ('EUR','GBP','USD')),
  account_type text check (account_type in ('investment','pension')),
  div_yield numeric(6,4) check (div_yield >= 0),
  purchase_value numeric(14,2) check (purchase_value is null or purchase_value >= 0),
  purchase_date date,
  verification_status public.verification_status not null default 'draft',
  evidence_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- upgrade path for an existing v0 investments table
alter table public.investments add column if not exists provider text;
alter table public.investments add column if not exists div_yield numeric(6,4) check (div_yield >= 0);
alter table public.investments add column if not exists purchase_value numeric(14,2) check (purchase_value is null or purchase_value >= 0);
alter table public.investments add column if not exists purchase_date date;

-- ---------------------------------------------------------------------------
-- recurring: salary, direct debits, standing orders, planned payments
-- ---------------------------------------------------------------------------
create table if not exists public.recurring (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind public.recurring_kind not null,
  amount numeric(14,2) not null check (amount >= 0),
  currency char(3) not null default 'EUR' check (currency in ('EUR','GBP','USD')),
  frequency public.recurring_frequency not null default 'monthly',
  day_of_month smallint check (day_of_month between 1 and 31),
  next_due_date date,
  account_id uuid references public.accounts(id) on delete cascade,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- transfers: internal movement between the user's own accounts
-- ---------------------------------------------------------------------------
create table if not exists public.transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  from_account_id uuid not null references public.accounts(id) on delete restrict,
  to_account_id uuid not null references public.accounts(id) on delete restrict,
  amount numeric(14,2) not null check (amount >= 0),
  currency char(3) not null default 'EUR' check (currency in ('EUR','GBP','USD')),
  fx_rate numeric(12,6),
  transferred_on date not null default current_date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- valuations: value history for accounts and investments
-- ---------------------------------------------------------------------------
create table if not exists public.valuations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entity_type text not null check (entity_type in ('account','investment')),
  entity_id uuid not null,
  value numeric(14,2) not null check (value >= 0),
  recorded_on date not null default current_date,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- transactions (retained for future use, not surfaced in v1 UI)
-- ---------------------------------------------------------------------------
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid references public.accounts(id) on delete cascade,
  name text not null,
  amount numeric(14,2) not null check (amount >= 0),
  currency char(3) not null default 'EUR',
  transaction_type public.transaction_kind not null,
  category text not null,
  occurred_on date not null,
  frequency text,
  is_imported boolean not null default false,
  verification_status public.verification_status not null default 'draft',
  evidence_url text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- upgrade path for the original table (missing statement-import columns)
alter table public.transactions add column if not exists account_id uuid references public.accounts(id) on delete cascade;
alter table public.transactions add column if not exists is_imported boolean not null default false;

-- ---------------------------------------------------------------------------
-- hw_categories: user-managed transaction categories + auto-classify keywords
-- ---------------------------------------------------------------------------
create table if not exists public.hw_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  keywords text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);

-- ---------------------------------------------------------------------------
-- row-level security
-- ---------------------------------------------------------------------------
alter table public.accounts enable row level security;
alter table public.investments enable row level security;
alter table public.recurring enable row level security;
alter table public.transfers enable row level security;
alter table public.transactions enable row level security;
alter table public.valuations enable row level security;
alter table public.hw_categories enable row level security;

drop policy if exists "owner manages accounts" on public.accounts;
create policy "owner manages accounts" on public.accounts for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "owner manages investments" on public.investments;
create policy "owner manages investments" on public.investments for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "owner manages recurring" on public.recurring;
create policy "owner manages recurring" on public.recurring for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "owner manages transfers" on public.transfers;
create policy "owner manages transfers" on public.transfers for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "owner manages transactions" on public.transactions;
create policy "owner manages transactions" on public.transactions for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "owner manages valuations" on public.valuations;
create policy "owner manages valuations" on public.valuations for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "owner manages categories" on public.hw_categories;
create policy "owner manages categories" on public.hw_categories for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- indexes
-- ---------------------------------------------------------------------------
create index if not exists accounts_user_idx on public.accounts(user_id);
create index if not exists investments_user_idx on public.investments(user_id);
create index if not exists recurring_user_idx on public.recurring(user_id);
create index if not exists transfers_user_idx on public.transfers(user_id);
create index if not exists transactions_user_date_idx on public.transactions(user_id, occurred_on desc);
create index if not exists transactions_account_idx on public.transactions(account_id, occurred_on desc);
create index if not exists valuations_entity_idx on public.valuations(entity_type, entity_id, recorded_on desc);
create index if not exists hw_categories_user_idx on public.hw_categories(user_id);