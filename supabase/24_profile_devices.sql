-- BEARN MIGRATION 24: PROFILE DEVICE REGISTRY AND REMOTE DEVICE SIGN-OUT.
-- Device IP is captured by the same-origin Pages Function using Cloudflare request headers.
create table if not exists public.user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_key uuid not null,
  device_name text not null default 'Perangkat',
  user_agent text,
  ip_address text,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  revoked_at timestamptz,
  unique(user_id, device_key)
);
create index if not exists user_devices_user_last_seen_idx
  on public.user_devices(user_id, last_seen desc);
alter table public.user_devices enable row level security;
revoke all on public.user_devices from anon, authenticated;

create or replace function public.bearn_register_my_device(
  p_device_key uuid,
  p_device_name text,
  p_user_agent text default null
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_count integer;
begin
  if v_uid is null then raise exception 'Sesi login tidak ditemukan.'; end if;
  insert into public.user_devices(user_id, device_key, device_name, user_agent, last_seen, revoked_at)
  values(v_uid, p_device_key, left(coalesce(nullif(trim(p_device_name),''),'Perangkat'),120), left(coalesce(p_user_agent,''),500), now(), null)
  on conflict(user_id,device_key) do update
    set device_name=excluded.device_name,
        user_agent=excluded.user_agent,
        last_seen=now()
    where user_devices.revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

create or replace function public.bearn_touch_my_device(p_device_key uuid)
returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_count integer;
begin
  if v_uid is null then return false; end if;
  update public.user_devices set last_seen=now()
   where user_id=v_uid and device_key=p_device_key and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

create or replace function public.bearn_list_my_devices(p_device_key uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_current uuid; v_result jsonb;
begin
  if v_uid is null then raise exception 'Sesi login tidak ditemukan.'; end if;
  v_current := p_device_key;
  select coalesce(jsonb_agg(jsonb_build_object(
    'device_key',d.device_key,
    'device_name',d.device_name,
    'ip_address',d.ip_address,
    'last_seen',d.last_seen,
    'is_current',d.device_key=v_current,
    'revoked',d.revoked_at is not null
  ) order by (d.device_key=v_current) desc,d.last_seen desc),'[]'::jsonb)
  into v_result
  from public.user_devices d
  where d.user_id=v_uid and d.last_seen > now()-interval '90 days';
  return v_result;
end;
$$;

create or replace function public.bearn_revoke_other_devices(p_device_key uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_current uuid; v_count integer;
begin
  if v_uid is null then raise exception 'Sesi login tidak ditemukan.'; end if;
  v_current := p_device_key;
  if v_current is null then
    raise exception 'Identitas perangkat saat ini tidak ditemukan. Muat ulang halaman lalu coba lagi.';
  end if;
  update public.user_devices
     set revoked_at=now()
   where user_id=v_uid and device_key<>v_current and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.bearn_register_my_device(uuid,text,text) from public, anon;
revoke all on function public.bearn_touch_my_device(uuid) from public, anon;
revoke all on function public.bearn_list_my_devices(uuid) from public, anon;
revoke all on function public.bearn_revoke_other_devices(uuid) from public, anon;
grant execute on function public.bearn_register_my_device(uuid,text,text) to authenticated;
grant execute on function public.bearn_touch_my_device(uuid) to authenticated;
grant execute on function public.bearn_list_my_devices(uuid) to authenticated;
grant execute on function public.bearn_revoke_other_devices(uuid) to authenticated;
