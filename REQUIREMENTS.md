# Happy Wallet — Requirements (v1)

Private, personal finance app for a single user living across the UK and the Netherlands.
All data is entered manually and stored in Firebase (Firestore + per-user rules; previously Supabase/Postgres + RLS).

## Purpose

- See, at a glance, where money stands across UK and Dutch bank accounts, investments and pensions.
- Manage (add / edit / verify / delete) accounts, investments and pensions in one place.
- See upcoming cash movement (salary, direct debits, standing orders, planned payments, interest) and spot cash-flow pressure before it happens.
- Move money between own accounts quickly without losing track.
- Be installable as a PWA on phone and desktop, with data synced through Supabase.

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
- Automatic bank connections (Open Banking, Plaid, etc.) — manual **CSV statement upload** is in scope (see "Statement import & analysis")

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

### 3. Manage — Bank accounts

- Add, edit, verify (draft → verified), delete bank accounts.
- Fields: name, institution, **country** (NL / UK / Other), **currency** (EUR / GBP / USD), balance, interest rate (optional), **interest payout frequency** (daily / weekly / monthly / yearly / none).
- **Value updates**: changing the balance records the update with its **as-of date** (defaults to today). Update history is kept in a `valuations` log; every manual edit appends one entry.
- Draft accounts excluded from totals until verified.

### 4. Manage — Investments

- Add, edit, verify, delete investments.
- **Grouped by provider/platform** (e.g. Freetrade, Trading212, Vanguard), with positions under each provider.
- Fields: name, **provider**, current value, currency, market (UK / NL / Other), **dividend yield (%)** (informational, passive-return context only), account type.
- **Value updates**: changing the current value records the update with its **as-of date** (defaults to today) in the same `valuations` log.

### 5. Manage — Pensions (separate section)

- Pensions are their own section/tab, separate from bank accounts and general investments.
- **Grouped by provider** (e.g. Legal & General, Hargreaves Lansdown).
- Fields: pension provider, current **value**, **currency**, market (optional), notes (optional).
- Verified pension values count toward the invested / net-worth totals.

### 6. Statement import & analysis (per bank account)

- Each bank account in Manage has an **Import statement** action.
- Upload a **CSV** statement only (PDF import is out of v1 scope).
- **Canonical CSV format**: headers `Date, Description, Amount`, one transaction per row, `Amount` **signed** — negative = debit/outgoing, positive = credit/incoming. Other layouts (debit/credit columns, Dutch Af/Bij, EUR "1.234,56" no-symbol amounts) are also understood by the same parser, but canonical files are guaranteed to work.
- Imported rows are stored as **verified transactions** linked to the account; history accumulates across imports so later analyses see earlier statements.
- **Category first pass + review**: every imported row is auto-classified by keyword rules. The category list and its keywords are **user-managed** (Manage → Categories: add, rename, delete, edit classification keywords; renaming re-labels existing transactions, deleting reassigns them to "uncategorised"). After an import, the results screen lists every saved row with its assigned category in a dropdown — the user can adjust any of them and the change saves instantly and feeds the AI advice snapshot.
- **Recurring detection**: the app groups by payee + amount and finds regular cadences (weekly / monthly / yearly), flags recurring **salary**, and **suggests** them — nothing is auto-created. One tap opens the recurring-payment form pre-filled (name, amount, account, kind; the detected cadence is noted for reference — recurring items are monthly) for review before saving.
- **Anomaly detection** flags:
  - unusually large one-off payments (vs. the account's typical outgoing amount),
  - payees not seen in earlier statements of that account (new payee),
  - irregular spacing in a detected recurring series (a missed or extra occurrence).
- All statement detection is deterministic rule-based code that runs in the browser; nothing is sent to a server for it.

### 6b. AI advice (LLM)

- Dedicated **Advice** view: an AI financial coach that analyses the user's data and answers follow-up questions in a short chat.
- Nothing is sent until the user presses **"Analyse my finances"**. The app then:
  1. builds a compact text **snapshot** in the browser (per-currency net worth, accounts with interest settings, investments & dividend yields, monthly recurring items, 3-month projections with negative-month flags, spending/income by category, reference FX rates), and
  2. POSTs it (plus the conversation so far) to a Supabase **Edge Function** `advice`, which verifies the user's JWT and forwards to the configured LLM.
- The LLM is **OpenAI-compatible** and fully configurable via secrets: `OPENAI_API_KEY` (required), `OPENAI_BASE_URL` (default `https://api.openai.com/v1`), `OPENAI_MODEL` (default `gpt-4o-mini`). No provider key lives in the browser.
- The model is instructed to be a pragmatic coach: base answers only on the snapshot, prioritise flagged negatives/obligations, never invent figures, use the user's language, and add a qualified disclaimer for investing/tax/legal advice.
- Conversation history is kept in-memory per session (nothing is stored server-side or in the database).

### 6c. AI category suggestions

- In **Statements → Past statements**, an **"✦ AI suggest categories"** button sends the currently filtered transactions to the configured LLM and returns a category suggestion for each row.
- Only the minimum context leaves the browser: payee/description, date, signed amount and currency (capped at **150 rows per run**; narrow the filters, e.g. `category = uncategorised`, to process more). The user's category list is also sent so the model can only pick from it.
- Suggestions are **never applied automatically** — each row shows a *suggest →* tag with a confirm/adjust dropdown; **Apply** saves one row, **Apply all** saves every changed row, **Discard** clears the list. Applying writes the chosen category straight to that transaction.
- Uses the same provider/key as AI advice (`OPENAI_API_KEY`, optional `OPENAI_BASE_URL` / `OPENAI_MODEL`) via a dedicated `categorise` edge function; replies outside the allowed categories fall back to `uncategorised`.

#### Setup (one-time, in the terminal)

```bash
supabase functions deploy categorise      # from this repo's root (supabase/functions/categorise)
```

Reuses the `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` secrets already set for `advice`.

#### Setup (one-time, in the terminal)

```bash
supabase login
supabase link --project-ref zjupaknoqvgjwcmhwirs   # your project ref
supabase functions deploy advice                    # from this repo's root (supabase/functions/advice)
supabase secrets set OPENAI_API_KEY=sk-…           # required
supabase secrets set OPENAI_BASE_URL=…             # optional; default OpenAI
supabase secrets set OPENAI_MODEL=…                # optional; default gpt-4o-mini
```

(Alternative: deploy the function in the Dashboard → Edge Functions, and set the same secrets there.)

## 6d. Data backup

- **More → Data backup** downloads every stored table (accounts, investments, recurring, valuations, transactions, category rules) as a single portable JSON file.
- The backup is user-scoped columns free (no account id inside), so it can be restored under a different account or used to migrate to another backend.
- This export is the safety net used by the ongoing Supabase → Firebase migration: export once now, import into the new build on first run.

#### Restore

- **More → Restore data** rebuilds all collections from a backup file after a destructive confirmation; it saves the backup's rows under new ids (keeping the links between records), then removes the previous `accounts`, `investments`, `recurring`, `valuations`, `transactions` and `hw_categories` rows of the signed-in user. If saving fails, the existing data is kept. Used for the one-time migration from Supabase.

## 6e. Supabase → Firebase migration (status)

- Backend replaced: Firestore replaces Postgres, Firebase Auth (email/password) replaces Supabase Auth (Google sign-in removed), and the AI edge functions moved to **Cloudflare Pages Functions** at `/api/advice` + `/api/categorise` (files in [functions/api/](./functions/api/), config in [wrangler.toml](./wrangler.toml), `nodejs_compat` compatibility flag enabled).
- Client: `db.js` is the Firestore facade (`dbList` / `dbInsert` / `dbUpdate` / `dbDelete` / `dbBulkAdd` / `dbBulkDelete`); no `supabase` client remains in `app.js`. IDs are Firestore document ids; sorting is client-side. `firestore.rules` scope all reads/writes to `request.auth.uid == resource.data.userId`.
- Hosting: Cloudflare Pages (static + functions, free tier) deploys from the GitHub repo root; `_routes.json` limits function invocations to `/api/*` so static assets stay on the unlimited free tier. The previous Netlify deployment is retired.
- When the migration cutover happens: 1) More → Data backup on the current live build, 2) release the Firebase build, 3) sign in with the same email and 4) More → Restore data.
- Remaining references (historical, no longer used): `supabase/functions/`, `supabase/schema.sql`, `netlify.toml` (deleted) and the setup/`supabase` CLI sections below; `service-worker.js` still bypasses Supabase URLs in addition to Firebase/googleapis.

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
| `transactions` | Imported statement history | account_id, name (payee), amount, currency, transaction_type (income / expense), category, occurred_on, is_imported |
| `hw_categories` | User-managed category list + classification keywords | name (unique per user), keywords (comma-separated auto-classification rules, longer matches win) |

Notes:

- Every row scoped to `user_id` with RLS policies (owner-only read/write).
- `verification_status`: `draft` → `verified` (user review flow), `archived` hidden from lists.
- Pensions use the `investments` table with `account_type = 'pension'` and a `provider`, surfaced as a separate UI section; general investments are grouped by `provider` (the platform, e.g. Freetrade).
- Recurring **interest credits** are derived from account settings for projections — they are not stored as separate rows, and any actual payout is reconcilable via the linked account.
- `balance` / `current_value` is the **latest** value; every manual value update appends a `valuations` row with the as-of date (default = today).
- **Known drift to repair** (run `supabase/migration-repair.sql` in the Supabase SQL Editor): `accounts` is missing `country` and `interest_payout_frequency`; `investments` is missing `div_yield`; `recurring` and `valuations` tables were never created; `transactions` is missing `account_id` (needed for statement import).
- **Investment performance** (run `supabase/investment-performance.sql` after `migration-repair.sql`): adds optional `purchase_value` and `purchase_date` to `investments` to power per-investment gains and the all-time return on Overview. The app degrades gracefully if this migration has not been run (purchase fields are hidden).
- **Category management** (run `supabase/categories.sql`): creates `hw_categories` so the live category list and import keywords are editable in Manage → Categories. The app degrades gracefully if not run (built-in defaults + regex rules stay in use, and the Categories panel shows how to enable it).

## Auth & privacy

- Email/password **and Google OAuth** sign-in (Supabase Auth), session persisted. A Google identity is automatically linked to an existing confirmed account with the same email, so data stays attached.
- Can be accessed from multiple devices (phone + desktop) via the same account.
- PWA: installable, works offline with cached shell; live data requires connectivity.

## Out of scope (stretch, not v1)

- PDF statement import, Open Banking links, budgets, automated AI-driven decisions/trades (the Advice view only **analyses and explains** — it never changes data).