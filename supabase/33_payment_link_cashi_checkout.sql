-- BEARN MIGRATION 33: Complete Cashi checkout for creator-priced Payment Links.
-- Apply after migrations 03, 08, 19 and 20.
alter table public.payment_links
  add column if not exists destination_url text;

alter table public.payment_link_orders
  add column if not exists checkout_reference text unique,
  add column if not exists provider_payload jsonb;

-- The server creates orders using the service role only. Keep public clients
-- from forging paid orders or wallet credits.
alter table public.payment_link_orders enable row level security;
revoke insert, update, delete on public.payment_link_orders from anon, authenticated;
grant select, insert, update on public.payment_link_orders to service_role;

drop policy if exists "payment orders buyer read" on public.payment_link_orders;
create policy "payment orders buyer read"
  on public.payment_link_orders for select to authenticated
  using (buyer_user_id = auth.uid());
drop policy if exists "payment orders seller read" on public.payment_link_orders;
create policy "payment orders seller read"
  on public.payment_link_orders for select to authenticated
  using (exists (
    select 1 from public.payment_links p
    where p.id = payment_link_orders.payment_link_id and p.user_id = auth.uid()
  ));

create index if not exists payment_link_orders_provider_reference_idx
  on public.payment_link_orders(provider_reference) where provider_reference is not null;

-- Derive the billed amount and revenue split from the published link record.
-- The browser/server request cannot choose a different amount or fee split.
create or replace function public.set_bearn_payment_link_order_amounts()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_price bigint;
begin
  select price into v_price
  from public.payment_links
  where id = new.payment_link_id and is_active = true;
  if v_price is null then
    raise exception 'Payment Link tidak ditemukan atau sudah tidak aktif.';
  end if;
  new.gross_amount := v_price;
  new.platform_fee := public.payment_link_fee_for_price(v_price);
  new.creator_net := v_price - new.platform_fee;
  if new.provider is null then new.provider := 'CASHI'; end if;
  return new;
end;
$$;

drop trigger if exists set_bearn_payment_link_order_amounts_before_insert
  on public.payment_link_orders;
create trigger set_bearn_payment_link_order_amounts_before_insert
before insert on public.payment_link_orders
for each row execute function public.set_bearn_payment_link_order_amounts();
create index if not exists payment_link_orders_checkout_reference_idx
  on public.payment_link_orders(checkout_reference) where checkout_reference is not null;

notify pgrst, 'reload schema';
