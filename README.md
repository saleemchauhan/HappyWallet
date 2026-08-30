# Happy Wallet

Happy Wallet is a responsive private-finance web app with Supabase authentication (email/password **and** Google Sign-In) and a Postgres database protected by row-level security. It is a Progressive Web App, so it can be installed from a browser on mobile after deployment.

## Connect secure persistence

1. Create a Supabase project and enable **Email** and **Google** authentication (see Google provider steps below).
2. In the Supabase SQL Editor, run [supabase/schema.sql](./supabase/schema.sql).
3. Copy `config.example.js` to `config.js` (already present locally) and set `SUPABASE_URL` and `SUPABASE_ANON_KEY` from **Project Settings → API**. Use the publishable/anon key only — never a service-role key.
4. Deploy these static files to a HTTPS host such as Vercel, Netlify, or Cloudflare Pages. In Supabase Authentication settings, add the deployed URL to **Site URL** and **Redirect URLs**.

## Enable Google Sign-In

1. **Google Cloud Console** → create a project (or reuse one) → **APIs & Services → OAuth consent screen** → set it to External, add `saleemchauhan@gmail.com` as a test user.
2. **APIs & Services → Credentials → Create Credentials → OAuth client ID** → type **Web application** → set the redirect URI to:
   `https://zjupaknoqvgjwcmhwirs.supabase.co/auth/v1/callback`
   Copy the Client ID and Client Secret.
3. **Supabase Dashboard → Authentication → Providers → Google** → enable it and paste the Client ID/Secret, set **Link existing users** on, save.
4. Add the app's URL (e.g. `http://127.0.0.1:8000`) under **Authentication → URL Configuration → Additional Redirect URLs**.

Data association for an existing email/password account that uses the same confirmed email is automatic (Supabase links the Google identity). If the app ever appears empty after a Google sign-in, run [supabase/associate-gmail.sql](./supabase/associate-gmail.sql) to move your rows to the Google user.

## Statement import

Upload statements from this computer: **Manage → an account → Statement**, choose the CSV file and press **Analyze statement**. Imported rows are stored and tagged with a category, feed the Overview analysis and the AI Advice view, and drive recurring/anomaly suggestions.

**Statement CSV format**: headers `Date, Description, Amount`, one row per transaction, `Amount` signed — negative = debit, positive = credit. After an import, a **category review** list shows every row's auto-assigned category with a dropdown to correct it (changes save instantly and feed the AI advice). In **Statements → Past statements** you can also let the AI suggest categories for the filtered transactions and review/apply them one by one (edge function `categorise`, same `OPENAI_API_KEY` secret as AI advice; deploy with `supabase functions deploy categorise`).

## Data safety model

- Every database row carries the authenticated owner ID.
- Row-level security policies prohibit other signed-in users from reading or writing it.
- New entries are saved as `draft` and excluded from totals until changed to `verified` through the review flow.

The dashboard deliberately starts with zero verified values after sign-in; shown values in the static layout are only visual placeholders before the secure data connection is configured.
