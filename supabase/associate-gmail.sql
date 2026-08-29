-- Happy Wallet — associate existing data with the Google account (saleemchauhan@gmail.com)
-- Run this ONLY if, after signing in with Google, the app appears empty.
-- Normally Supabase auto-links a matching confirmed email, so this is a safety net.
--
-- WHAT IT DOES:
--   1. Finds the auth user whose email is saleemchauhan@gmail.com,
--      and uses the identity whose provider = 'google' (the Google sign-in).
--   2. Finds the account that currently owns the data rows (your original password sign-in).
--   3. Moves every data row from the old owner to the Google user.
--
-- Safe to re-run (idempotent): once rows are moved, sources and targets are the same.

do $$
declare
  target uuid;               -- Google user (saleemchauhan@gmail.com)
  source uuid;               -- current data owner (old email/password user)
  hp_email constant text := 'saleemchauhan@gmail.com';
begin
  -- 1) Target = the user connected to saleemchauhan@gmail.com (prefer the Google identity).
  select u.id into target
  from auth.identities i
  join auth.users u on u.id = i.user_id
  where u.email = hp_email and i.provider = 'google'
  order by i.created_at asc
  limit 1;

  -- If there is no Google identity yet (e.g. you haven't signed in with Google once),
  -- fall back to any user with that email.
  if target is null then
    select id into target from auth.users where email = hp_email order by created_at asc limit 1;
  end if;

  if target is null then
    raise notice 'No auth user found with email % — sign in with Google once, then re-run this.', hp_email;
    return;
  end if;

  -- 2) Source = the user that owns account rows right now (that is the data to keep).
  select user_id into source from public.accounts limit 1;

  if source is null then
    raise notice 'No existing account rows found — nothing to move.';
    return;
  end if;

  if source = target then
    raise notice 'Rows already belong to the target user — nothing to do.';
    return;
  end if;

  -- 3) Reassign rows in every user-scoped table.
  update public.accounts      set user_id = target where user_id = source;
  update public.investments   set user_id = target where user_id = source;
  update public.recurring     set user_id = target where user_id = source;
  update public.transfers     set user_id = target where user_id = source;
  update public.valuations    set user_id = target where user_id = source;
  update public.transactions  set user_id = target where user_id = source;

  raise notice 'Moved all data from % to % (%). Done.', source, target, hp_email;
end $$;