-- BEARN migration 20: persist the Cashi create-order response for reconciliation.
-- Apply in Supabase SQL Editor before deploying updated payment functions.
alter table public.auto_link_orders
  add column if not exists provider_payload jsonb;

-- Refresh PostgREST schema cache so the new column is immediately visible.
notify pgrst, 'reload schema';
