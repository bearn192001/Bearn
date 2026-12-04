-- BEARN MIGRATION 31: PAYMENT LINK ACCESS RULES
-- Automatic access: active VIP OR at least one successfully paid withdrawal.
-- Members meeting neither condition may apply; admin approval grants access.
-- Admin may approve/reject any pending application regardless of VIP/withdrawal.

create or replace function public.bearn_payment_link_user_eligible(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select
    exists (
      select 1
      from public.vip_memberships as v
      where v.user_id = p_user_id
        and v.status = 'active'
        and (v.starts_at is null or v.starts_at <= now())
        and (v.expires_at is null or v.expires_at > now())
    )
    or exists (
      select 1
      from public.withdraw_requests as w
      where w.user_id = p_user_id
        and w.status = 'paid'
    );
$$;
revoke all on function public.bearn_payment_link_user_eligible(uuid) from public, anon, authenticated;

create or replace function public.get_my_payment_link_access()
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_request public.payment_link_access_requests%rowtype;
  v_vip boolean := false;
  v_withdraw boolean := false;
  v_approved boolean := false;
  v_can_create boolean := false;
begin
  if v_uid is null then
    raise exception 'Silakan login terlebih dahulu.';
  end if;

  select exists (
    select 1 from public.vip_memberships as v
    where v.user_id = v_uid
      and v.status = 'active'
      and (v.starts_at is null or v.starts_at <= now())
      and (v.expires_at is null or v.expires_at > now())
  ) into v_vip;

  select exists (
    select 1 from public.withdraw_requests as w
    where w.user_id = v_uid and w.status = 'paid'
  ) into v_withdraw;

  select * into v_request
  from public.payment_link_access_requests as r
  where r.user_id = v_uid
  order by r.created_at desc
  limit 1;

  v_approved := coalesce(v_request.status = 'approved', false);
  v_can_create := v_vip or v_withdraw or v_approved;

  return jsonb_build_object(
    'vip_active', v_vip,
    'has_paid_withdraw', v_withdraw,
    'request_status', case when v_can_create then null else v_request.status end,
    'admin_note', v_request.admin_note,
    'can_create', v_can_create
  );
end;
$$;
revoke all on function public.get_my_payment_link_access() from public, anon;
grant execute on function public.get_my_payment_link_access() to authenticated;

create or replace function public.submit_payment_link_access_request(
  p_username text,
  p_email text,
  p_full_name text,
  p_reason text
) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_username text;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Silakan login terlebih dahulu.';
  end if;

  if public.bearn_payment_link_user_eligible(v_uid) then
    raise exception 'Akses Payment Link kamu sudah terbuka otomatis. Silakan buat Payment Link.';
  end if;

  if length(trim(coalesce(p_username, ''))) < 2
     or length(trim(coalesce(p_full_name, ''))) < 2
     or length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Lengkapi username, nama lengkap, dan alasan minimal 10 karakter.';
  end if;

  select lower(u.email) into v_email
  from auth.users as u where u.id = v_uid;

  select lower(p.username) into v_username
  from public.profiles as p where p.user_id = v_uid;

  if lower(trim(coalesce(p_email, ''))) is distinct from coalesce(v_email, '') then
    raise exception 'Gmail harus sama dengan email yang terdaftar pada akun BEARN.';
  end if;

  if lower(trim(coalesce(p_username, ''))) is distinct from coalesce(v_username, '') then
    raise exception 'Username tidak sesuai dengan akun BEARN.';
  end if;

  if exists (
    select 1 from public.payment_link_access_requests as r
    where r.user_id = v_uid and r.status = 'pending'
  ) then
    raise exception 'Pengajuan Payment Link kamu masih menunggu verifikasi admin.';
  end if;

  insert into public.payment_link_access_requests(user_id, username, email, full_name, reason)
  values(v_uid, trim(p_username), trim(p_email), trim(p_full_name), trim(p_reason))
  returning id into v_id;

  insert into public.notifications(user_id, title, body)
  select p.user_id, 'Pengajuan Payment Link baru',
    format('Pengajuan dari @%s (%s) menunggu pemeriksaan admin.', trim(p_username), trim(p_full_name))
  from public.profiles as p where p.role = 'admin';

  return v_id;
end;
$$;
revoke all on function public.submit_payment_link_access_request(text, text, text, text) from public, anon;
grant execute on function public.submit_payment_link_access_request(text, text, text, text) to authenticated;

create or replace function public.admin_review_payment_link_access(
  p_request_id uuid,
  p_status text,
  p_admin_note text default null
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_request public.payment_link_access_requests%rowtype;
  v_note text := nullif(trim(coalesce(p_admin_note, '')), '');
begin
  select p.role into v_role
  from public.profiles as p
  where p.user_id = auth.uid();

  if v_role is distinct from 'admin' then
    raise exception 'Akses ditolak. Hanya admin yang dapat memproses pengajuan.';
  end if;

  if p_status not in ('approved', 'rejected') then
    raise exception 'Status persetujuan tidak valid.';
  end if;
  if p_status = 'rejected' and v_note is null then
    raise exception 'Alasan penolakan wajib diisi.';
  end if;

  select r.* into v_request
  from public.payment_link_access_requests as r
  where r.id = p_request_id
  for update;

  if not found then
    raise exception 'Pengajuan Payment Link tidak ditemukan.';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'Pengajuan ini sudah pernah diproses.';
  end if;

  update public.payment_link_access_requests as r
  set status = p_status,
      admin_note = v_note,
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where r.id = p_request_id;

  if p_status = 'approved' then
    insert into public.notifications(user_id, title, body)
    values (
      v_request.user_id,
      'Pengajuan Payment Link disetujui',
      'Pengajuan Payment Link kamu telah disetujui admin. Sekarang kamu dapat membuat Payment Link. Catatan admin: ' || coalesce(v_note, 'Tidak ada catatan tambahan.')
    );
  else
    insert into public.notifications(user_id, title, body)
    values (
      v_request.user_id,
      'Pengajuan Payment Link ditolak',
      'Pengajuan Payment Link kamu ditolak. Alasan: ' || v_note
    );
  end if;

  return jsonb_build_object('success', true, 'status', p_status);
end;
$$;
revoke all on function public.admin_review_payment_link_access(uuid, text, text) from public, anon;
grant execute on function public.admin_review_payment_link_access(uuid, text, text) to authenticated;

create or replace function public.bearn_can_create_payment_link()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null
    and (
      public.bearn_payment_link_user_eligible(auth.uid())
      or exists (
        select 1 from public.payment_link_access_requests as r
        where r.user_id = auth.uid() and r.status = 'approved'
      )
    );
$$;
revoke all on function public.bearn_can_create_payment_link() from public, anon;
grant execute on function public.bearn_can_create_payment_link() to authenticated;

drop policy if exists "payment links owner insert" on public.payment_links;
drop policy if exists "payment links approved creator insert" on public.payment_links;
create policy "payment links eligible or approved creator insert"
on public.payment_links
for insert to authenticated
with check (
  user_id = auth.uid()
  and public.bearn_can_create_payment_link()
);
