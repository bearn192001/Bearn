-- BEARN migration 41: align all Cashi order amounts with the configured link price.
-- Apply after migration 40. Cashi create-order receives the exact Bearn base price.
-- Provider-side fees are not guessed from the undocumented `fee` response field.

-- Existing paid-direct links created before price was populated keep the established
-- Rp2,500 default. Explicit non-zero link prices are preserved.
update public.auto_links
set price = 2500
where access_mode in ('paid_direct', 'choice')
  and coalesce(price, 0) < 2000;

-- Keep the established 20% BEARN / 80% creator split, but derive it from the
-- price stored on each Auto Link instead of hardcoding Rp2,500 / Rp500 / Rp2,000.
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
     or v_mode not in ('paid_direct', 'choice') or v_published is distinct from true then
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

-- Migration 10 and 19 installed two BEFORE INSERT triggers in some projects.
-- Both functions now share the same calculation, so trigger order cannot change it.
create or replace function public.set_bearn_auto_link_order_amounts()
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
     or v_mode not in ('paid_direct', 'choice') or v_published is distinct from true then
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

-- Keep both existing triggers for compatibility with installations that have either
-- trigger name; each computes identical values from auto_links.price.
drop trigger if exists set_auto_link_order_amounts_before_insert on public.auto_link_orders;
create trigger set_auto_link_order_amounts_before_insert
before insert on public.auto_link_orders
for each row execute function public.set_auto_link_order_amounts();

drop trigger if exists set_bearn_auto_link_order_amounts_before_insert on public.auto_link_orders;
create trigger set_bearn_auto_link_order_amounts_before_insert
before insert on public.auto_link_orders
for each row execute function public.set_bearn_auto_link_order_amounts();

alter table public.auto_link_orders
  alter column buyer_total_amount set default 2500;

-- Refresh PostgREST schema cache.
notify pgrst, 'reload schema';

-- Keep the admin editor inside Cashi's documented amount range.
create or replace function public.bearn_admin_update_link(
  p_type text,
  p_link_id uuid,
  p_title text,
  p_content text default null,
  p_description text default null,
  p_destination_url text default null,
  p_price bigint default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_count integer := 0;
begin
  select role into v_role from public.profiles where user_id = auth.uid();
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin.'; end if;
  if nullif(trim(p_title), '') is null then raise exception 'Judul wajib diisi.'; end if;

  if p_type = 'auto' then
    if p_price is not null and (p_price < 2000 or p_price > 10000000) then
      raise exception 'Harga akses Auto Link harus Rp2.000 sampai Rp10.000.000.';
    end if;
    update public.auto_links
      set title = trim(p_title),
          content_text = coalesce(p_content, content_text),
          destination_url = coalesce(nullif(trim(p_destination_url), ''), destination_url),
          price = case when access_mode in ('paid_direct', 'choice') then coalesce(p_price, price) else price end,
          updated_at = now()
    where id = p_link_id and moderation_status <> 'deleted';
  elsif p_type = 'payment' then
    if p_price is null or p_price < 2000 or p_price > 10000000 then
      raise exception 'Harga Payment Link harus Rp2.000 sampai Rp10.000.000 sesuai batas Cashi.';
    end if;
    update public.payment_links
      set title = trim(p_title),
          description = coalesce(p_description, description),
          destination_url = coalesce(nullif(trim(p_destination_url), ''), destination_url),
          price = p_price
    where id = p_link_id and moderation_status <> 'deleted';
  else
    raise exception 'Jenis link tidak valid.';
  end if;

  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'Link tidak ditemukan atau sudah dihapus.'; end if;
  return jsonb_build_object('success', true);
end;
$$;
revoke all on function public.bearn_admin_update_link(text, uuid, text, text, text, text, bigint) from public, anon;
grant execute on function public.bearn_admin_update_link(text, uuid, text, text, text, text, bigint) to authenticated;

notify pgrst, 'reload schema';
