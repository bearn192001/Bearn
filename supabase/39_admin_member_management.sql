-- BEARN MIGRATION 39: ADMIN MEMBER MANAGEMENT
-- Run after migrations 00-38 in Supabase SQL Editor.
begin;

alter table public.profiles
  add column if not exists account_status text not null default 'active',
  add column if not exists blocked_note text,
  add column if not exists blocked_at timestamptz;
alter table public.profiles drop constraint if exists profiles_account_status_check;
alter table public.profiles add constraint profiles_account_status_check
  check (account_status in ('active','blocked','deleted'));

create index if not exists user_devices_user_seen_idx on public.user_devices(user_id,last_seen desc);

-- A member must never be able to unblock themselves through direct table updates.
create or replace function public.bearn_guard_account_status()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.account_status is distinct from old.account_status and auth.uid() is not null
     and not exists (select 1 from public.profiles a where a.user_id=auth.uid() and a.role='admin') then
    raise exception 'Perubahan status akun hanya dapat dilakukan admin.';
  end if;
  return new;
end $$;
drop trigger if exists bearn_guard_account_status on public.profiles;
create trigger bearn_guard_account_status before update of account_status on public.profiles
for each row execute function public.bearn_guard_account_status();

create or replace function public.bearn_admin_list_members()
returns jsonb language plpgsql stable security definer
set search_path=public,auth,pg_temp as $$
declare v_role text; v_result jsonb;
begin
  select role into v_role from public.profiles where user_id=auth.uid();
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin.'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v_result
  from (
    select p.user_id,p.full_name,p.username,p.role,p.account_status,p.blocked_note,p.blocked_at,
      p.created_at,u.email,u.last_sign_in_at,
      coalesce(w.topup_balance,0) as topup_balance,
      coalesce(w.earning_balance,0) as earning_balance,
      coalesce(w.topup_balance,0)+coalesce(w.earning_balance,0) as current_balance,
      d.last_seen,d.device_name,
      (d.last_seen is not null and d.last_seen >= now()-interval '5 minutes') as is_online,
      (select count(*) from public.auto_links a where a.user_id=p.user_id and coalesce(a.moderation_status,'active')<>'deleted') as auto_link_count,
      (select count(*) from public.payment_links l where l.user_id=p.user_id and coalesce(l.moderation_status,'active')<>'deleted') as payment_link_count
    from public.profiles p
    left join auth.users u on u.id=p.user_id
    left join public.wallet_accounts w on w.user_id=p.user_id
    left join lateral (select ud.last_seen,ud.device_name from public.user_devices ud
      where ud.user_id=p.user_id and ud.revoked_at is null order by ud.last_seen desc limit 1) d on true
    where p.account_status <> 'deleted'
  ) x;
  return v_result;
end $$;

create or replace function public.bearn_admin_set_member_status(p_user_id uuid,p_status text,p_note text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_role text; v_count integer;
begin
  select role into v_role from public.profiles where user_id=auth.uid();
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin.'; end if;
  if p_status not in ('active','blocked') then raise exception 'Status member tidak valid.'; end if;
  if p_user_id=auth.uid() then raise exception 'Admin tidak dapat memblokir dirinya sendiri.'; end if;
  update public.profiles set account_status=p_status,
    blocked_note=case when p_status='blocked' then nullif(trim(coalesce(p_note,'')),'') else null end,
    blocked_at=case when p_status='blocked' then now() else null end,updated_at=now()
  where user_id=p_user_id and role<>'admin';
  get diagnostics v_count=row_count;
  if v_count=0 then raise exception 'Member tidak ditemukan atau tindakan tidak diizinkan.'; end if;
  return jsonb_build_object('success',true,'status',p_status);
end $$;

create or replace function public.bearn_admin_delete_member(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_role text; v_target_role text; v_count integer;
begin
  select role into v_role from public.profiles where user_id=auth.uid();
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin.'; end if;
  if p_user_id=auth.uid() then raise exception 'Admin tidak dapat menghapus akunnya sendiri.'; end if;
  select role into v_target_role from public.profiles where user_id=p_user_id;
  if v_target_role is null or v_target_role='admin' then raise exception 'Member tidak ditemukan atau akun admin tidak boleh dihapus dari panel ini.'; end if;
  -- Retain financial/order history and foreign-key integrity. The account is
  -- permanently disabled and hidden from the member directory (soft delete).
  update public.profiles set account_status='deleted',blocked_note='Akun dihapus oleh admin BEARN.',blocked_at=now(),updated_at=now()
    where user_id=p_user_id and role='member';
  get diagnostics v_count=row_count;
  if v_count > 0 then
    update public.auto_links set moderation_status='blocked',moderation_note='Pemilik akun telah dihapus oleh admin BEARN.',moderated_at=now(),is_published=false,updated_at=now()
      where user_id=p_user_id and moderation_status<>'deleted';
    update public.payment_links set moderation_status='blocked',moderation_note='Pemilik akun telah dihapus oleh admin BEARN.',moderated_at=now(),is_active=false
      where user_id=p_user_id and moderation_status<>'deleted';
  end if;
  if v_count=0 then raise exception 'Member tidak ditemukan atau sudah dihapus.'; end if;
  return jsonb_build_object('success',true,'deleted',true,'mode','soft_delete');
end $$;

revoke all on function public.bearn_admin_list_members() from public,anon;
revoke all on function public.bearn_admin_set_member_status(uuid,text,text) from public,anon;
revoke all on function public.bearn_admin_delete_member(uuid) from public,anon;
grant execute on function public.bearn_admin_list_members() to authenticated;
grant execute on function public.bearn_admin_set_member_status(uuid,text,text) to authenticated;
grant execute on function public.bearn_admin_delete_member(uuid) to authenticated;
commit;
