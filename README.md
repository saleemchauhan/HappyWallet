# HappyWallet

> A private personal finance app built around snapshots: record what is in each account, watch it change, and take the file to any AI you like for advice.

HappyWallet is a responsive web app (PWA) for bank accounts, investments and pensions across GBP, EUR and USD. There are no bank connections and no statement uploads. You type in balances when you want to.

## What it does

**Snapshots**
- Snapshots can be partial: fill in only the accounts you want to update, and the rest keep their last known balance, shown with its own date
- An account with no balance yet is shown as missing and never counted as 0
- Saving the newest one also updates the current balances, in a single all-or-nothing write
- The dashboard is organised by date: pick a snapshot date to see net worth and every account on that day, and the change since the snapshot before
- Snapshots can be saved for earlier dates, at that day's exchange rates, and edited later
- There is one snapshot per date; saving the same date again updates it

**Advice from any AI, by hand**
- Download a Markdown file, or copy the text, and give it to any AI chat
- It holds the latest balances, totals in GBP, the change since last time and all past snapshots
- Anything that looks like an account number in an account name is taken out
- The app itself never sends your data to an AI provider

**Also**
- Net worth in GBP using European Central Bank reference rates, stored with each snapshot so past totals never move
- Backup and restore as a JSON file
- Start fresh: after a backup, clear all history and balances but keep the list of accounts

## Stack

| Layer | Technology |
|---|---|
| Frontend | HTML / CSS / JavaScript PWA, no build step |
| Authentication | Firebase Auth |
| Data | Cloud Firestore, protected by Security Rules |
| Hosting | Cloudflare Pages (static files only) |
| Exchange rates | ECB reference rates via Frankfurter |

`logic.js` holds the pure calculations (totals, changes, the download, backup links). `app.js` is the interface and `db.js` the Firestore access.

## Security model

Every stored document carries a `userId`, and Firestore rules enforce owner-only access: reads, updates and deletes require ownership, and creates require the signed-in user's id.

## Earlier versions

HappyWallet used to import CSV statements, project cash flow and have AI features. All were removed on 31 December 2026 in favour of snapshots; cash flow is planned to return in a new design. Transactions, categories and scheduled payments saved before then stay in Firestore and in backups until you use Start fresh.

## Running locally

Serve the folder with any static web server and put your Firebase web config in `config.js`.

Run the tests with `node --test tests/*.test.mjs` (Node 22, no install needed).

## More

- [Requirements](./REQUIREMENTS.md)
- [Firestore security rules](./firestore.rules)
