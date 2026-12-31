# Happy Wallet — Requirements (v1)

Private, personal finance app for a single user living across the UK and the Netherlands.
All data is entered manually and stored in Firebase (Firestore + per-user rules; previously Supabase/Postgres + RLS).

## Purpose

- Take a **snapshot** of every account whenever wanted, and download the snapshots to ask any AI for advice by hand.
- See, at a glance, where money stands across UK and Dutch bank accounts, investments and pensions.
- Manage (add / edit / delete) accounts, investments and pensions in one place.
- See upcoming cash movement (salary, direct debits, standing orders, planned payments, interest) and spot cash-flow pressure before it happens.
- Move money between own accounts quickly without losing track.
- Be installable as a PWA on phone and desktop, with data synced through Firebase.

## Users & usage

- Single user. No sharing, no multi-tenant teams.
- Countries in scope: **United Kingdom (GBP)** and **Netherlands (EUR)**. Other country/currency is "Other".

## Non-goals (explicitly dropped in v1)

The current static prototype shows these; they are **not** part of v1 and should be removed or hidden:

- Transaction history / spending categorisation and monthly spend charts
- Budgets / monthly plans
- Bill cataloguing as a spending ledger with notifications/reminders
  (recurring **payments** for cash-flow projection ARE in scope — see Cash flow)
- Opportunities / recommendations ("Worth a look": idle cash, ISA allowance, streaming overlap)
- Shared / household access
- Automatic bank connections (Open Banking, Plaid, etc.)
- Statement import, transaction categories, spending analysis and in-app AI features (removed 31 December 2026)

## Screens (v1)

### 1. Overview

- Total net worth **split by currency** for detail.
  - Show GBP total and EUR total side by side (e.g. "€34,210 · £18,450").
  - Show a **single combined total in GBP**, converting the other currencies at the **latest ECB reference rate** (e.g. "£32,050"), clearly labelled as converted.
  - Show a **live reference rate** (e.g. "£1 = €1.132") so the combined picture can be eyeballed.
- Cash & equivalents per currency, driven only by **verified** accounts.
- Invested total per currency, driven only by **verified** investments **and** pensions.
- List of bank accounts with balances and their currency.
- Quick action: **Transfer money** between own accounts.
- Cash-flow summary strip: projected net movement for the next 3 months per currency, with any flagged pressure.
- No static/placeholder persona or fake figures — the dashboard must render only real user data.

### 2. Cash flow

- Recurring cash-moving items, all managed here (add / edit / pause / delete):
  - **Direct debits** — outgoing, linked to an account.
  - **Standing orders** — outgoing, same treatment.
  - **Planned payments** — payments you know are coming.
  - **Salary** — recurring incoming income, added the same way.
  - Every recurring item: name, amount, currency, linked account — **monthly only** (no day or start-date; the app plans them once per month).
- Projection for each account over the next 3 months, **rolled up to calendar months** (not specific days): each month shows net movement and the projected end-of-month balance; **flag months where the account balance would go negative** → this is the "cash-flow issue" surface.
- Bank account interest: rate is set on the account; **interest is credited back to the originating account** and can be paid **daily, weekly, monthly or yearly** (configurable per account).

### 3. Accounts — Bank accounts

- Add, edit, delete bank accounts. A balance may be negative (overdraft).
- Fields: name, institution, **country** (NL / UK / Other), **currency** (EUR / GBP / USD), balance, interest rate (optional), **interest payout frequency** (daily / weekly / monthly / yearly / none).
- **Value updates**: changing the balance records the update with its **as-of date** (defaults to today). Update history is kept in a `valuations` log; every manual edit appends one entry.
- New accounts count toward totals straight away. Older records still marked `draft` do not count until a snapshot (or **Count it**) confirms them.

### 4. Accounts — Investments

- Add, edit, delete investments.
- **Grouped by provider/platform** (e.g. Freetrade, Trading212, Vanguard), with positions under each provider.
- Fields: name, **provider**, current value, currency, market (UK / NL / Other), **dividend yield (%)** (informational, passive-return context only), account type.
- **Value updates**: changing the current value records the update with its **as-of date** (defaults to today) in the same `valuations` log.

### 5. Accounts — Pensions (separate section)

- Pensions are their own section/tab, separate from bank accounts and general investments.
- **Grouped by provider** (e.g. Legal & General, Hargreaves Lansdown).
- Fields: pension provider, current **value**, **currency**, market (optional), notes (optional).
- Verified pension values count toward the invested / net-worth totals.

### 6. Snapshots

- **New snapshot** lists every bank account, investment and pension, filled in with the latest balances. Only the ones that moved need changing. Every account needs a value.
- Saving is all or nothing. It stores the snapshot, updates the current balances and adds changed ones to the `valuations` log.
- One snapshot per day: saving again on the same day updates it.
- Each snapshot keeps its own exchange rates and account names, so later edits, deletions and rate changes never alter it.
- History shows net worth and each account with the change since the snapshot before. A snapshot can be deleted; current balances stay.
- **Download snapshots** (Markdown) or **Copy text** gives a file for any AI chat: latest balances, totals, changes, all past snapshots, and values logged before the first snapshot. Account numbers typed into names are taken out. The app sends nothing to an AI provider.

## 6d. Data backup

- **Accounts → Backup → Data backup** downloads every stored table (accounts, investments, recurring, valuations, transactions, category rules) as a single portable JSON file.
- The backup is user-scoped columns free (no account id inside), so it can be restored under a different account or used to migrate to another backend.
- The backup includes snapshots, and the `transactions` and `hw_categories` saved before statement import was removed. Restoring a backup made before snapshots existed keeps the current snapshots.
- This export is the safety net used by the ongoing Supabase → Firebase migration: export once now, import into the new build on first run.

#### Restore

- **Accounts → Backup → Restore data** rebuilds all collections from a backup file after a destructive confirmation; it saves the backup's rows under new ids (keeping the links between records), then removes the previous `accounts`, `investments`, `recurring`, `valuations`, `transactions` and `hw_categories` rows of the signed-in user. If saving fails, the existing data is kept. Used for the one-time migration from Supabase.

## 6e. Supabase → Firebase migration (status)

- Backend replaced: Firestore replaces Postgres, Firebase Auth (email/password) replaces Supabase Auth (Google sign-in removed). The AI endpoints were removed on 31 December 2026.
- Client: `db.js` is the Firestore facade (`dbList` / `dbInsert` / `dbUpdate` / `dbDelete` / `dbBulkAdd` / `dbBulkDelete`); no `supabase` client remains in `app.js`. IDs are Firestore document ids; sorting is client-side. `firestore.rules` scope all reads/writes to `request.auth.uid == resource.data.userId`.
- Hosting: Cloudflare Pages (static files only, free tier) deploys from the GitHub repo root. The previous Netlify deployment is retired.
- The rest of the `supabase/` folder is historical and no longer used.

## Multi-currency handling

- Each record carries its own currency (EUR / GBP / USD).
- Per-currency totals are computed separately for detail, and a **single combined total in GBP** is shown by converting every currency with the latest ECB reference rate (display only — stored values are never rewritten).
- A live reference rate is fetched for display only (never used to rewrite stored values).
- Proposed source: ECB-based Frankfurter API (`https://api.frankfurter.app/latest?from=GBP&to=EUR`), no API key, CORS-enabled, free. Fall back to a previously fetched rate when offline.

## Data model

| Table | Purpose | Key fields |
|---|---|---|
| `accounts` | Bank accounts | name, institution, balance, country, currency, annual_interest_rate, rate_type, interest_payout_frequency (daily / monthly / yearly / none), verification_status |
| `investments` | General investments / pensions | name, **provider** (platform or pension provider), current_value, currency, market, **div_yield** (%, informational — e.g. 4.5), **purchase_value** (cost basis, optional), **purchase_date** (optional), account_type (`investment` / `pension`), verification_status |
| `recurring` | Planned cash movement | name, kind (`direct_debit` / `standing_order` / `planned_payment` / `salary`), amount, currency, account_id, active — every entry is **monthly** (day_of_month internal anchor, defaults to 1; no day/date entry in the UI) |
| `valuations` | Value history for accounts & investments | entity_type (`account` / `investment`), entity_id, value, recorded_on (defaults to today), created_at |
| `snapshots` | Balances of every account on one day | taken_on, created_at, rates (eurPerGbp, usdPerGbp, date), items (entity_id, kind, name, provider, currency, value, interest_rate) |
| `transactions` | No longer used; kept for backups. Imported statement history | account_id, name (payee), amount, currency, transaction_type (income / expense), category, occurred_on, is_imported |
| `hw_categories` | No longer used; kept for backups. User-managed category list + classification keywords | name (unique per user), keywords (comma-separated auto-classification rules, longer matches win) |

Notes:

- Every row scoped to `user_id` with RLS policies (owner-only read/write).
- `verification_status`: `draft` → `verified` (user review flow), `archived` hidden from lists.
- Pensions use the `investments` table with `account_type = 'pension'` and a `provider`, surfaced as a separate UI section; general investments are grouped by `provider` (the platform, e.g. Freetrade).
- Recurring **interest credits** are derived from account settings for projections — they are not stored as separate rows, and any actual payout is reconcilable via the linked account.
- `balance` / `current_value` is the **latest** value; every manual value update appends a `valuations` row with the as-of date (default = today).
- **Known drift to repair** (run `supabase/migration-repair.sql` in the Supabase SQL Editor): `accounts` is missing `country` and `interest_payout_frequency`; `investments` is missing `div_yield`; `recurring` and `valuations` tables were never created; `transactions` is missing `account_id` (needed for statement import).
- **Investment performance** (run `supabase/investment-performance.sql` after `migration-repair.sql`): adds optional `purchase_value` and `purchase_date` to `investments` to power per-investment gains and the all-time return on Overview. The app degrades gracefully if this migration has not been run (purchase fields are hidden).

## Auth & privacy

- Email/password **and Google OAuth** sign-in (Supabase Auth), session persisted. A Google identity is automatically linked to an existing confirmed account with the same email, so data stays attached.
- Can be accessed from multiple devices (phone + desktop) via the same account.
- PWA: installable, works offline with cached shell; live data requires connectivity.

## Out of scope (stretch, not v1)

- Open Banking links, budgets, automated decisions or trades.
