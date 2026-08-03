# Northstar

Northstar is a responsive private-finance web app with Supabase authentication and a Postgres database protected by row-level security. It is a Progressive Web App, so it can be installed from a browser on mobile after deployment.

## Connect secure persistence

1. Create a Supabase project and enable Email authentication.
2. In the Supabase SQL Editor, run [supabase/schema.sql](./supabase/schema.sql).
3. Copy `config.example.js` to `config.js` (already present locally) and set `SUPABASE_URL` and `SUPABASE_ANON_KEY` from **Project Settings → API**. Use the publishable/anon key only — never a service-role key.
4. Deploy these static files to a HTTPS host such as Vercel, Netlify, or Cloudflare Pages. In Supabase Authentication settings, add the deployed URL to **Site URL** and **Redirect URLs**.

## Data safety model

- Every database row carries the authenticated owner ID.
- Row-level security policies prohibit other signed-in users from reading or writing it.
- New entries are saved as `draft` and excluded from totals and recommendations until changed to `verified` through the review flow.
- Recommendation evidence is stored separately with a source URL and check date so an assertion can be traced back to its proof.

The dashboard deliberately starts with zero verified values after sign-in; shown values in the static layout are only visual placeholders before the secure data connection is configured.
