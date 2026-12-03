-- PAYMENT LINK ACCESS APPROVAL
-- Members may request access; actual link creation is gated by VIP + one paid withdrawal + admin approval.

create table if not exists public.payment_link_access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null,
  email text not null,
  full_name text not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_note text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists payment_link_access_requests_status_created_idx
  on public.payment_link_access_requests(status, created_at desc);
create index if not exists payment_link_access_requests_user_created_idx
  on public.payment_link_access_requests(user_id, created_at desc);
create unique index if not exists payment_link_access_one_pending_per_user_idx
  on public.payment_link_access_requests(user_id) where status = 'pending';

alter table public.payment_link_access_requests enable row level security;
drop policy if exists "payment link access request owner read" on public.payment_link_access_requests;
create policy "payment link access request owner read"
  on public.payment_link_access_requests for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.payment_link_access_requests from anon, authenticated;
grant select on public.payment_link_access_requests to authenticated;

create or replace function public.bearn_payment_link_user_eligible(p_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    exists (
      select 1 from public.vip_memberships v
      where v.user_id = p_user_id and v.status = 'active'
        and (v.starts_at is null or v.starts_at <= now())
        and (v.expires_at is null or v.expires_at > now())
    )
    and exists (
      select 1 from public.withdraw_requests w
      where w.user_id = p_user_id and w.status = 'paid'
    );
$$;
revoke all on function public.bearn_payment_link_user_eligible(uuid) from public, anon, authenticated;

create or replace function public.get_my_payment_link_access()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_request public.payment_link_access_requests%rowtype;
  v_vip boolean := false;
  v_withdraw boolean := false;
  v_approved boolean := false;
begin
  if v_uid is null then raise exception 'Silakan login terlebih dahulu.'; end if;
  select exists(select 1 from public.vip_memberships v where v.user_id=v_uid and v.status='active'
    and (v.starts_at is null or v.starts_at<=now()) and (v.expires_at is null or v.expires_at>now())) into v_vip;
  select exists(select 1 from public.withdraw_requests w where w.user_id=v_uid and w.status='paid') into v_withdraw;
  select * into v_request from public.payment_link_access_requests
    where user_id=v_uid order by created_at desc limit 1;
  v_approved := coalesce(v_request.status='approved',false);
  return jsonb_build_object(
    'vip_active',v_vip,
    'has_paid_withdraw',v_withdraw,
    'request_status',v_request.status,
    'admin_note',v_request.admin_note,
    'can_create',(v_vip and v_withdraw and v_approved)
  );
end;
$$;
revoke all on function public.get_my_payment_link_access() from public, anon;
grant execute on function public.get_my_payment_link_access() to authenticated;

create or replace function public.submit_payment_link_access_request(
  p_username text, p_email text, p_full_name text, p_reason text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_email text; v_username text; v_id uuid;
begin
  if v_uid is null then raise exception 'Silakan login terlebih dahulu.'; end if;
  if length(trim(coalesce(p_username,''))) < 2 or length(trim(coalesce(p_full_name,''))) < 2
     or length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'Lengkapi username, nama lengkap, dan alasan minimal 10 karakter.';
  end if;
  select lower(email) into v_email from auth.users where id=v_uid;
  select lower(username) into v_username from public.profiles where user_id=v_uid;
  if lower(trim(coalesce(p_email,''))) is distinct from coalesce(v_email,'') then
    raise exception 'Gmail harus sama dengan email yang terdaftar pada akun BEARN.';
  end if;
  if lower(trim(coalesce(p_username,''))) is distinct from coalesce(v_username,'') then
    raise exception 'Username tidak sesuai dengan akun BEARN.';
  end if;
  if exists(select 1 from public.payment_link_access_requests where user_id=v_uid and status='pending') then
    raise exception 'Pengajuan Payment Link kamu masih menunggu verifikasi admin.';
  end if;
  insert into public.payment_link_access_requests(user_id,username,email,full_name,reason)
  values(v_uid,trim(p_username),trim(p_email),trim(p_full_name),trim(p_reason)) returning id into v_id;
  insert into public.notifications(user_id,title,body)
  select p.user_id,'Pengajuan Payment Link baru',format('Pengajuan dari @%s (%s) menunggu pemeriksaan admin.',trim(p_username),trim(p_full_name))
  from public.profiles p where p.role='admin';
  return v_id;
end;
$$;
revoke all on function public.submit_payment_link_access_request(text,text,text,text) from public, anon;
grant execute on function public.submit_payment_link_access_request(text,text,text,text) to authenticated;

create or replace function public.admin_get_payment_link_access_requests(p_status text default 'all', p_limit integer default 250)
returns table(
  id uuid, user_id uuid, username text, email text, full_name text, reason text,
  status text, admin_note text, created_at timestamptz, vip_active boolean, has_paid_withdraw boolean
) language plpgsql stable security definer set search_path = public as $$
declare v_role text;
begin
  select role into v_role from public.profiles where user_id=auth.uid();
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin yang dapat melihat pengajuan Payment Link.'; end if;
  if p_status not in ('all','pending','approved','rejected') then raise exception 'Filter status tidak valid.'; end if;
  return query
  select r.id,r.user_id,r.username,r.email,r.full_name,r.reason,r.status,r.admin_note,r.created_at,
    exists(select 1 from public.vip_memberships v where v.user_id=r.user_id and v.status='active'
      and (v.starts_at is null or v.starts_at<=now()) and (v.expires_at is null or v.expires_at>now())),
    exists(select 1 from public.withdraw_requests w where w.user_id=r.user_id and w.status='paid')
  from public.payment_link_access_requests r
  where p_status='all' or r.status=p_status
  order by r.created_at desc limit greatest(1,least(coalesce(p_limit,250),500));
end;
$$;
revoke all on function public.admin_get_payment_link_access_requests(text,integer) from public, anon;
grant execute on function public.admin_get_payment_link_access_requests(text,integer) to authenticated;

create or replace function public.admin_review_payment_link_access(
  p_request_id uuid, p_status text, p_admin_note text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_role text; v_request public.payment_link_access_requests%rowtype; v_note text := nullif(trim(coalesce(p_admin_note,'')),'');
begin
  select role into v_role from public.profiles where user_id=auth.uid();
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin yang dapat memproses pengajuan.'; end if;
  if p_status not in ('approved','rejected') then raise exception 'Status persetujuan tidak valid.'; end if;
  if p_status='rejected' and v_note is null then raise exception 'Alasan penolakan wajib diisi.'; end if;
  select * into v_request from public.payment_link_access_requests where id=p_request_id for update;
  if not found then raise exception 'Pengajuan Payment Link tidak ditemukan.'; end if;
  if v_request.status <> 'pending' then raise exception 'Pengajuan ini sudah pernah diproses.'; end if;
  if p_status='approved' and not public.bearn_payment_link_user_eligible(v_request.user_id) then
    raise exception 'Belum dapat disetujui. Member wajib memiliki VIP aktif dan minimal satu withdraw berstatus berhasil dibayar.';
  end if;
  update public.payment_link_access_requests set status=p_status,admin_note=v_note,reviewed_by=auth.uid(),reviewed_at=now()
  where id=p_request_id;
  if p_status='approved' then
    insert into public.notifications(user_id,title,body)
    values(v_request.user_id,'Pengajuan Payment Link disetujui','Pengajuan Payment Link kamu telah disetujui admin. Sekarang kamu dapat membuat Payment Link. Catatan admin: '||coalesce(v_note,'Tidak ada catatan tambahan.'));
  else
    insert into public.notifications(user_id,title,body)
    values(v_request.user_id,'Pengajuan Payment Link ditolak','Pengajuan Payment Link kamu ditolak. Alasan: '||v_note);
  end if;
  return jsonb_build_object('success',true,'status',p_status);
end;
$$;
revoke all on function public.admin_review_payment_link_access(uuid,text,text) from public, anon;
grant execute on function public.admin_review_payment_link_access(uuid,text,text) to authenticated;

-- Database-level guard: direct REST inserts are blocked unless all three requirements are met.
create or replace function public.bearn_can_create_payment_link()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
    and public.bearn_payment_link_user_eligible(auth.uid())
    and exists(select 1 from public.payment_link_access_requests r
      where r.user_id=auth.uid() and r.status='approved');
$$;
revoke all on function public.bearn_can_create_payment_link() from public, anon;
grant execute on function public.bearn_can_create_payment_link() to authenticated;

drop policy if exists "payment links owner insert" on public.payment_links;
create policy "payment links approved creator insert" on public.payment_links
  for insert to authenticated
  with check (user_id=auth.uid() and public.bearn_can_create_payment_link());
