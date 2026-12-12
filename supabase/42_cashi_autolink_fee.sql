-- BEARN migration 42: include the documented 0.7% Cashi fee in AutoLink buyer total.
-- Apply this migration in Supabase SQL Editor before deploying the updated Edge Functions.
-- The creator/platform split remains based on the AutoLink base price (gross_amount).
-- Cashi receives buyer_total_amount = base price + 0.7% fee.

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
  v_cashi_fee bigint;
  v_buyer_total bigint;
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

  v_cashi_fee := round(v_price * 0.007)::bigint;
  v_buyer_total := v_price + v_cashi_fee;

  if v_buyer_total > 10000000 then
    raise exception 'Total harga termasuk biaya Cashi melebihi batas Rp10.000.000.';
  end if;

  new.gross_amount := v_price;
  new.platform_fee := round(v_price * 0.20)::bigint;
  new.creator_net := v_price - new.platform_fee;
  new.buyer_total_amount := v_buyer_total;
  if new.provider is null then new.provider := 'CASHI'; end if;
  return new;
end;
$$;

-- Remove both historical trigger names to avoid duplicate amount calculations.
drop trigger if exists set_auto_link_order_amounts_before_insert on public.auto_link_orders;
drop trigger if exists set_bearn_auto_link_order_amounts_before_insert on public.auto_link_orders;

create trigger set_auto_link_order_amounts_before_insert
before insert on public.auto_link_orders
for each row execute function public.set_auto_link_order_amounts();

notify pgrst, 'reload schema';
