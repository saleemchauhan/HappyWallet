# Happy Wallet

Happy Wallet is a responsive private-finance web app with Firebase authentication (email/password) and a Firestore database protected by per-user security rules. It is a Progressive Web App, so it can be installed from a browser on mobile after deployment. Everything is hosted for free: static files + serverless endpoints on Cloudflare Pages, data + auth on Firebase's free (Spark) plan.

## Connect secure persistence (Firebase, free tier)

1. Create a Firebase project and enable **Email/Password** in **Authentication → Sign-in method**.
2. Create a **Cloud Firestore** database in Production mode (`(default)` location).
3. Paste the contents of [firestore.rules](./firestore.rules) under **Firestore → Rules** so every document is only readable/writable by its owner.
4. Add your deployed pages.dev (or custom) URL under **Authentication → Settings → Authorized domains** so password-reset links work.
5. Copy the Firebase web-app config from **Project settings → Your apps → Web** into `FIREBASE_CONFIG` in [config.js](./config.js) (the public/apiKey value is safe to expose).

## Hosting & AI endpoints (Cloudflare Pages, free tier)

Deploy from the GitHub repo: **Cloudflare → Workers & Pages → Create → Pages → Connect to Git** (repo root, no build command, output directory `/`). Pushes to `main` auto-deploy, and [wrangler.toml](./wrangler.toml) enables the Node.js compatibility the functions need. The static files are served free & unlimited; [\_routes.json](./_routes.json) makes sure only `/api/*` counts as a function call (Workers free plan: 100k requests/day).

The AI features run as Pages Functions at `/api/advice` and `/api/categorise` (files in [functions/api/](./functions/api/)). They verify a Firebase ID token before touching the OpenAI key, so the key never reaches the browser.

Environment variables to set (Pages project → Settings → Environment variables):

- `OPENAI_API_KEY` — required.
- `OPENAI_BASE_URL` — optional, defaults to the OpenAI API.
- `OPENAI_MODEL` — optional model override.
- `FIREBASE_PROJECT_ID` — optional, defaults to `happywallet-30b4e`.

## Statement import

Upload statements from this computer: **Manage → an account → Statement**, choose the CSV file and press **Analyze statement**. Imported rows are stored and tagged with a category, feed the Overview analysis and the AI Advice view, and drive recurring/anomaly suggestions.

**Statement CSV format**: headers `Date, Description, Amount`, one row per transaction, `Amount` signed — negative = debit, positive = credit. After an import, a **category review** list shows every row's auto-assigned category with a dropdown to correct it (changes save instantly and feed the AI advice). In **Statements → Past statements** you can also let the AI suggest categories for the filtered transactions and review/apply them one by one (same `OPENAI_API_KEY` secret as AI advice).

## Backup & restore

**More → Data backup** downloads every record as a portable JSON file. **More → Restore data** replaces all data on every device with the contents of a backed-up file (after confirmation). This guarantees a clean one-time migration path from the previous Supabase backend.

## Data safety model

- Every Firestore document carries the authenticated owner `userId`.
- [firestore.rules](./firestore.rules) prohibit any other user from reading or writing a document.
- New entries are saved as `draft` and excluded from totals until changed to `verified` through the review flow.

The dashboard deliberately starts with zero verified values after sign-in; shown values in the static layout are only visual placeholders before the secure data connection is configured.