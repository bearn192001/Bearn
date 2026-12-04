-- BEARN MIGRATION 32: FIX PAYMENT LINK TABLE PRIVILEGES
-- RLS policies control WHICH rows a member may insert.
-- PostgreSQL table grants control WHETHER the role may access the table at all.
-- The create-payment-link page inserts directly into public.payment_links as
-- the authenticated Supabase user, so authenticated needs INSERT privilege.

grant usage on schema public to authenticated;
grant insert on table public.payment_links to authenticated;

-- Keep row-level security enabled. This policy permits only:
-- 1) the signed-in user inserting a row for their own user_id; and
-- 2) users whose access is automatic (active VIP OR >=1 paid withdrawal),
--    or who have an admin-approved Payment Link access request.
alter table public.payment_links enable row level security;

drop policy if exists "payment links owner insert" on public.payment_links;
drop policy if exists "payment links approved creator insert" on public.payment_links;
drop policy if exists "payment links eligible or approved creator insert" on public.payment_links;

create policy "payment links eligible or approved creator insert"
on public.payment_links
for insert
to authenticated
with check (
  user_id = auth.uid()
  and public.bearn_can_create_payment_link()
);

-- Do not grant INSERT to anon. Existing SELECT/UPDATE policies remain unchanged.
revoke insert on table public.payment_links from anon;
