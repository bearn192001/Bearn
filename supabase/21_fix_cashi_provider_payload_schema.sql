-- Run this in Supabase SQL Editor for the SAME project used by the deployed functions.
-- Safe to run repeatedly.
alter table public.auto_link_orders
  add column if not exists provider_payload jsonb;

notify pgrst, 'reload schema';
