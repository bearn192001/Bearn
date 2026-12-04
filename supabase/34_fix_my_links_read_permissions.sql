-- BEARN MIGRATION 34: FIX MY LINK / MY AUTOLINK / MY PAYMENTLINK READ PERMISSIONS
-- Run this file in Supabase SQL Editor.
--
-- The My Link pages read public.auto_links and public.payment_links directly
-- with the signed-in user's Supabase client. RLS policies alone are not enough:
-- the PostgreSQL role also needs table-level SELECT privileges.
--
-- RLS remains enabled and continues to decide which rows each role can see.

grant usage on schema public to anon, authenticated, service_role;

-- Signed-in members can read rows allowed by the existing RLS policies
-- (including their own links).
grant select on table public.auto_links to authenticated;
grant select on table public.payment_links to authenticated;

-- Public pages can read only published/active rows, as restricted by the
-- existing "auto links public read published" and
-- "payment links public read active" RLS policies.
grant select on table public.auto_links to anon;
grant select on table public.payment_links to anon;

-- Keep server-side Cloudflare/Supabase service operations working.
grant select, insert, update, delete on table public.auto_links to service_role;
grant select, insert, update, delete on table public.payment_links to service_role;

-- Ensure RLS is not accidentally disabled. These statements do not remove
-- or weaken any existing row-level policies.
alter table public.auto_links enable row level security;
alter table public.payment_links enable row level security;
