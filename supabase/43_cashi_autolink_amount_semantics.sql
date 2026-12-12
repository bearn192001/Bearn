-- BEARN migration 43: follow Cashi's documented create-order amount semantics.
-- Cashi create-order.amount must equal the AutoLink base price.
-- Cashi's `fee` response field is metadata; it is not a percentage to add to
-- create-order.amount. The settled amount may be higher (see Cashi docs example).
-- Creator/platform split remains calculated from the base price.

create or replace function public.set_auto_link_order_amounts()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_price bigint;
  v_mode text;
  v_published boolean;
begin
  select price, access_mode, is_published
    into v_price, v_mode, v_published
  from public.auto_links
  where id = new.auto_link_id;

  if v_price is null or v_price < 2000 or v_price > 10000000
     or v_mode not in ('paid_direct', 'choice')
     or v_published is distinct from true then
    raise exception 'Auto Link tidak tersedia atau nominal akses harus Rp2.000 sampai Rp10.000.000.';
  end if;

  new.gross_amount := v_price;
  new.platform_fee := round(v_price * 0.20)::bigint;
  new.creator_net := v_price - new.platform_fee;
  new.buyer_total_amount := v_price;
  if new.provider is null then new.provider := 'CASHI'; end if;
  return new;
end;
$$;

-- Replace the legacy duplicate trigger function too, so no older trigger
-- can overwrite the amount using the previous 0.7% assumption.
create or replace function public.set_bearn_auto_link_order_amounts()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  return public.set_auto_link_order_amounts();
end;
$$;

drop trigger if exists set_auto_link_order_amounts_before_insert on public.auto_link_orders;
drop trigger if exists set_bearn_auto_link_order_amounts_before_insert on public.auto_link_orders;

create trigger set_auto_link_order_amounts_before_insert
before insert on public.auto_link_orders
for each row execute function public.set_auto_link_order_amounts();

alter table public.auto_link_orders
  alter column buyer_total_amount set default 2500;

notify pgrst, 'reload schema';
