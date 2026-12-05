-- BEARN MIGRATION 38: PROFILE LINK METRICS AND INDIVIDUAL DEVICE REMOVAL
-- Run in Supabase SQL Editor after migration 24 and the payment-link migrations.

create or replace function public.bearn_my_payment_link_sales(p_link_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := auth.uid(); v_count bigint;
begin
  if v_uid is null then raise exception 'Sesi login tidak ditemukan.'; end if;
  if not exists(select 1 from public.payment_links where id=p_link_id and user_id=v_uid) then
    raise exception 'Payment Link tidak ditemukan.';
  end if;
  select count(*)::bigint into v_count
  from public.payment_link_orders
  where payment_link_id=p_link_id and status='paid';
  return coalesce(v_count,0);
end;
$$;
revoke all on function public.bearn_my_payment_link_sales(uuid) from public, anon;
grant execute on function public.bearn_my_payment_link_sales(uuid) to authenticated;

create or replace function public.bearn_revoke_my_device(
  p_device_key uuid,
  p_current_device_key uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := auth.uid(); v_count integer;
begin
  if v_uid is null then raise exception 'Sesi login tidak ditemukan.'; end if;
  if p_device_key is null or p_current_device_key is null or p_device_key=p_current_device_key then
    raise exception 'Perangkat yang sedang digunakan tidak dapat dihapus.';
  end if;
  update public.user_devices
     set revoked_at=now()
   where user_id=v_uid and device_key=p_device_key and device_key<>p_current_device_key
     and revoked_at is null;
  get diagnostics v_count=row_count;
  return v_count>0;
end;
$$;
revoke all on function public.bearn_revoke_my_device(uuid,uuid) from public, anon;
grant execute on function public.bearn_revoke_my_device(uuid,uuid) to authenticated;
