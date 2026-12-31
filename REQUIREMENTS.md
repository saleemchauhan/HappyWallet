# Happy Wallet: requirements

Private, personal finance app for one person living across the UK and the Netherlands. All balances are typed in by hand and stored in Firebase.

## Purpose

- Take a **snapshot** of every bank account, investment and pension whenever wanted.
- See where money stood on any snapshot date, and how it changed.
- Download the snapshots to ask any AI for advice by hand.

## Not in the app

- Bank connections, statement import, transactions, categories and spending analysis.
- In-app AI. The app sends nothing to an AI provider.
- Cash flow and scheduled payments. Removed on 31 December 2026, to be redesigned once snapshots work well.
- Budgets, sharing with other people, automated decisions or trades.

## Screens

### Overview

- Organised by **snapshot date**. The date on screen is the largest thing on the page, with how long ago it was.
- A strip of dates, the net worth chart and the table of all snapshots each switch the whole page to that date.
- For the chosen date: net worth in GBP, the split between bank accounts, investments and pensions, and every account in its own currency next to its value on the previous snapshot date.
- With the latest snapshot only: a notice when accounts have changed since it was taken.
- Download or copy all snapshots for an AI chat.
- Without snapshots, the page asks for the first one.

### Snapshot form

- Lists every bank account, investment and pension with its last known balance and date. Every field is optional and starts blank; at least one must be filled in.
- A blank account is not the same as 0. It uses its last known balance from an earlier snapshot or the `valuations` log, marked with that date. With no earlier balance it is shown as missing and left out of totals.
- Carried balances are worked out when read, so adding or correcting an earlier snapshot updates later ones.
- The date can be today or earlier. One snapshot per date: saving the same date again updates it.
- Saving is all or nothing. The newest snapshot also updates the current balances and adds changed ones to the `valuations` log. Earlier dates never touch current balances.
- Each snapshot keeps its own exchange rates and account names, so later edits, deletions and rate changes never alter it. Past dates use the European Central Bank (ECB) rates of that day.
- A snapshot can be edited or deleted; current balances stay.

### Accounts

- Add, edit and delete bank accounts, investments and pensions. New ones count straight away.
- Bank account: name, provider, country (NL / UK / Other), currency (EUR / GBP / USD), balance (may be negative), interest rate.
- Investment or pension: name, provider, market, currency, current value, dividend yield, purchase value and date. Grouped by provider, with growth since purchase.
- Changing a balance here records it in the `valuations` log with its as-of date.

### Backup (a tab in Accounts)

- **Data backup** downloads every stored table as one JSON file, including data the app no longer shows.
- **Restore data** replaces all data with a backup after confirmation. Rows are saved under new ids with their links kept, and old rows are removed only once every new row is saved; if saving fails, the existing data is kept. A backup from before snapshots existed keeps the current snapshots.
- **Start fresh** deletes everything except the list of accounts and empties the balances. It needs a backup download first.

## The download for AI

- Balances that were not updated are marked with the date they come from, and missing accounts are named as not included.
- Markdown: latest balances, totals, changes, all snapshots, and values logged before the first snapshot.
- Account numbers typed into names are taken out.

## Currencies

- Every record keeps its own currency. Totals are shown in GBP.
- Rates come from the ECB through Frankfurter (`https://api.frankfurter.app`). When it cannot be reached, the last known rates are used and marked as approximate.

## Data model (Firestore)

Every document has a `userId`, and `firestore.rules` allow only its owner to read or write it. `db.js` is the only file that talks to Firestore.

| Collection | Purpose | Key fields |
|---|---|---|
| `accounts` | Bank accounts | name, institution, balance (null after Start fresh), country, currency, annual_interest_rate, rate_type, verification_status |
| `investments` | Investments and pensions | name, provider, current_value (null after Start fresh), currency, market, div_yield, purchase_value, purchase_date, account_type (`investment` / `pension`), verification_status |
| `snapshots` | Balances of every account on one day | taken_on, created_at, rates (eurPerGbp, usdPerGbp, date), items (entity_id, kind, name, provider, currency, value, interest_rate), skipped (the accounts left blank, same fields without value), updated_at |
| `valuations` | Value log | entity_type (`account` / `investment`), entity_id, value, recorded_on |
| `recurring`, `transactions`, `hw_categories` | No longer used. Kept only so backup, restore and Start fresh handle old data | |

`verification_status` is `verified` for new records. Older `draft` records do not count until a snapshot (or **Count it**) confirms them. `archived` records are hidden.

## Access

- Email and password sign-in with Firebase Auth, on any device.
- Installable on phone and desktop. The app shell works offline; data needs a connection.
- Cloudflare Pages hosts the static files and deploys from the main branch.
