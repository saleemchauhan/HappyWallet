-- ============================================================================
-- Happy Wallet · Investment performance tracking
-- Adds optional cost-basis columns to the `investments` table so the app can
-- show gains/losses (unrealised) per investment and an all-time return figure.
--
-- Safe to run multiple times. Run this in the Supabase SQL Editor.
-- ============================================================================

alter table public.investments add column if not exists purchase_value numeric(14,2) check (purchase_value is null or purchase_value >= 0);
alter table public.investments add column if not exists purchase_date date;

comment on column public.investments.purchase_value is 'Total cost basis of the position in the investment''s currency (optional).';
comment on column public.investments.purchase_date is 'When the position was bought (optional). Used for holding-period context.';

-- Existing RLS policies already cover these columns (they apply to the whole
-- table), so no new policies are needed. Verify with:
--   select policyname from pg_policies where tablename = 'investments';