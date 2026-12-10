
-- BEARN MIGRATION 37: LINK MANAGEMENT + ADMIN MODERATION
-- Soft deletion preserves historical orders and makes shared URLs show a tombstone.
begin;

alter table public.auto_links
  add column if not exists moderation_status text not null default 'active',
  add column if not exists moderation_note text,
  add column if not exists moderated_at timestamptz,
  add column if not exists deleted_at timestamptz;
alter table public.payment_links
  add column if not exists moderation_status text not null default 'active',
  add column if not exists moderation_note text,
  add column if not exists moderated_at timestamptz,
  add column if not exists deleted_at timestamptz;

alter table public.auto_links drop constraint if exists auto_links_moderation_status_check;
alter table public.auto_links add constraint auto_links_moderation_status_check
  check (moderation_status in ('active','blocked','deleted'));
alter table public.payment_links drop constraint if exists payment_links_moderation_status_check;
alter table public.payment_links add constraint payment_links_moderation_status_check
  check (moderation_status in ('active','blocked','deleted'));

create index if not exists auto_links_owner_created_idx on public.auto_links(user_id,created_at desc);
create index if not exists payment_links_owner_created_idx on public.payment_links(user_id,created_at desc);
create index if not exists auto_links_moderation_status_idx on public.auto_links(moderation_status);
create index if not exists payment_links_moderation_status_idx on public.payment_links(moderation_status);

-- Public status lookup reveals only status and a safe notice, never link content.
create or replace function public.bearn_public_link_status(p_type text,p_slug text)
returns jsonb language plpgsql stable security definer
set search_path=public,pg_temp as $$
declare v_status text; v_note text;
begin
 if p_type='auto' then
   select moderation_status,moderation_note into v_status,v_note
   from public.auto_links where slug=p_slug limit 1;
 elsif p_type='payment' then
   select moderation_status,moderation_note into v_status,v_note
   from public.payment_links where slug=p_slug limit 1;
 else
   return jsonb_build_object('status','not_found');
 end if;
 if v_status is null then return jsonb_build_object('status','not_found'); end if;
 return jsonb_build_object('status',v_status,'message',
   case v_status when 'blocked' then coalesce(nullif(v_note,''),'Link ini diblokir oleh admin BEARN.')
   when 'deleted' then 'Link ini sudah dihapus oleh pemiliknya.'
   else 'active' end);
end $$;
revoke all on function public.bearn_public_link_status(text,text) from public;
grant execute on function public.bearn_public_link_status(text,text) to anon,authenticated;

-- Owner soft-delete. Never physically delete a row referenced by a purchase/order.
create or replace function public.bearn_owner_delete_link(p_type text,p_link_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_uid uuid:=auth.uid(); v_count integer:=0;
begin
 if v_uid is null then raise exception 'Silakan login terlebih dahulu.'; end if;
 if p_type='auto' then
   update public.auto_links set moderation_status='deleted',deleted_at=now(),is_published=false,updated_at=now()
   where id=p_link_id and user_id=v_uid and moderation_status<>'deleted';
   get diagnostics v_count=row_count;
 elsif p_type='payment' then
   update public.payment_links set moderation_status='deleted',deleted_at=now(),is_active=false
   where id=p_link_id and user_id=v_uid and moderation_status<>'deleted';
   get diagnostics v_count=row_count;
 else raise exception 'Jenis link tidak valid.'; end if;
 if v_count=0 then raise exception 'Link tidak ditemukan atau sudah dihapus.'; end if;
 return jsonb_build_object('success',true,'status','deleted');
end $$;
revoke all on function public.bearn_owner_delete_link(text,uuid) from public,anon;
grant execute on function public.bearn_owner_delete_link(text,uuid) to authenticated;

-- Admin list includes complete AutoLink text and PaymentLink details, plus owner identity.
create or replace function public.bearn_admin_list_all_links()
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_role text; v_result jsonb;
begin
 select role into v_role from public.profiles where user_id=auth.uid();
 if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin.'; end if;
 select jsonb_build_object(
  'auto',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
    select a.id,a.user_id,p.username,p.full_name,a.title,a.slug,a.content_text,a.destination_url,
      a.access_mode,a.price,a.click_count,a.is_published,a.moderation_status,a.moderation_note,a.created_at
    from public.auto_links a left join public.profiles p on p.user_id=a.user_id
  ) x),'[]'::jsonb),
  'payment',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
    select l.id,l.user_id,p.username,p.full_name,l.title,l.slug,l.description,l.destination_url,
      l.price,l.platform_fee,l.creator_net,l.is_active,l.moderation_status,l.moderation_note,l.created_at
    from public.payment_links l left join public.profiles p on p.user_id=l.user_id
  ) x),'[]'::jsonb)
 ) into v_result;
 return v_result;
end $$;
revoke all on function public.bearn_admin_list_all_links() from public,anon;
grant execute on function public.bearn_admin_list_all_links() to authenticated;

create or replace function public.bearn_admin_update_link(
 p_type text,p_link_id uuid,p_title text,p_content text default null,
 p_description text default null,p_destination_url text default null,p_price bigint default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_role text; v_count integer:=0;
begin
 select role into v_role from public.profiles where user_id=auth.uid();
 if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin.'; end if;
 if nullif(trim(p_title),'') is null then raise exception 'Judul wajib diisi.'; end if;
 if p_type='auto' then
   if p_price is not null and (p_price<2000 or p_price>10000000) then raise exception 'Harga akses Auto Link harus Rp2.000 sampai Rp10.000.000.'; end if;
   update public.auto_links set title=trim(p_title),content_text=coalesce(p_content,content_text),
     destination_url=coalesce(nullif(trim(p_destination_url),''),destination_url),
     price=case when access_mode in ('paid_direct','choice') then coalesce(p_price,price) else price end,
     updated_at=now()
   where id=p_link_id and moderation_status<>'deleted';
 elsif p_type='payment' then
   if p_price is null or p_price<2000 or p_price>10000000 then raise exception 'Harga Payment Link harus Rp2.000 sampai Rp10.000.000 sesuai batas Cashi.'; end if;
   update public.payment_links set title=trim(p_title),description=coalesce(p_description,description),
     destination_url=coalesce(nullif(trim(p_destination_url),''),destination_url),price=p_price
   where id=p_link_id and moderation_status<>'deleted';
 else raise exception 'Jenis link tidak valid.'; end if;
 get diagnostics v_count=row_count;
 if v_count=0 then raise exception 'Link tidak ditemukan atau sudah dihapus.'; end if;
 return jsonb_build_object('success',true);
end $$;
revoke all on function public.bearn_admin_update_link(text,uuid,text,text,text,text,bigint) from public,anon;
grant execute on function public.bearn_admin_update_link(text,uuid,text,text,text,text,bigint) to authenticated;

create or replace function public.bearn_admin_moderate_link(
 p_type text,p_link_id uuid,p_status text,p_note text default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_role text; v_count integer:=0;
begin
 select role into v_role from public.profiles where user_id=auth.uid();
 if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin.'; end if;
 if p_status not in ('active','blocked','deleted') then raise exception 'Status tidak valid.'; end if;
 if p_type='auto' then
   update public.auto_links set moderation_status=p_status,moderation_note=nullif(trim(coalesce(p_note,'')),''),
     moderated_at=now(),is_published=(p_status='active'),deleted_at=case when p_status='deleted' then now() else null end,updated_at=now()
   where id=p_link_id;
 elsif p_type='payment' then
   update public.payment_links set moderation_status=p_status,moderation_note=nullif(trim(coalesce(p_note,'')),''),
     moderated_at=now(),is_active=(p_status='active'),deleted_at=case when p_status='deleted' then now() else null end
   where id=p_link_id;
 else raise exception 'Jenis link tidak valid.'; end if;
 get diagnostics v_count=row_count;
 if v_count=0 then raise exception 'Link tidak ditemukan.'; end if;
 return jsonb_build_object('success',true,'status',p_status);
end $$;
revoke all on function public.bearn_admin_moderate_link(text,uuid,text,text) from public,anon;
grant execute on function public.bearn_admin_moderate_link(text,uuid,text,text) to authenticated;

-- Members can update only their own links; soft delete is performed through the RPC above.
grant select,insert on public.auto_links,public.payment_links to authenticated;
grant update (title,content_text,destination_url,updated_at) on public.auto_links to authenticated;
grant update (title,description,destination_url,price) on public.payment_links to authenticated;
grant select on public.auto_links,public.payment_links to anon;
grant select,insert,update,delete on public.auto_links,public.payment_links to service_role;
alter table public.auto_links enable row level security;
alter table public.payment_links enable row level security;

create or replace function public.bearn_get_auto_content(p_token_hash text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_session public.auto_link_flow_sessions%rowtype;
  v_link public.auto_links%rowtype;
  v_result jsonb;
begin
  select * into v_session from public.auto_link_flow_sessions
    where token_hash = p_token_hash for update;
  if not found or v_session.expires_at <= now() then
    raise exception 'Sesi tidak valid atau kedaluwarsa';
  end if;
  select * into v_link from public.auto_links where id = v_session.auto_link_id;
  if not found or not v_link.is_published or coalesce(v_link.moderation_status,'active') <> 'active' or v_link.access_mode not in ('free_tags','choice') then
    raise exception 'Auto Link tidak aktif';
  end if;
  if not (v_session.tag1_completed and v_session.tag2_completed and v_session.tag3_completed) then
    raise exception 'Semua tahap Tag harus diselesaikan terlebih dahulu';
  end if;
  v_result := public.bearn_finalize_auto_flow(p_token_hash);
  return jsonb_build_object(
    'content_text', v_link.content_text,
    'destination_url', v_link.destination_url,
    'counted', coalesce((v_result->>'counted')::boolean, false),
    'view_count', coalesce((v_result->>'view_count')::bigint, 0),
    'earned_amount', coalesce((v_result->>'earned_amount')::bigint, 0)
  );
end;
$$;

create or replace function public.bearn_finalize_auto_flow(p_token_hash text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_session public.auto_link_flow_sessions%rowtype;
  v_link public.auto_links%rowtype;
  v_settings public.auto_link_earning_settings%rowtype;
  v_event_id uuid;
  v_view_number bigint;
  v_view_count bigint;
  v_rate integer;
  v_earning bigint := 0;
  v_counted boolean := false;
begin
  select * into v_session from public.auto_link_flow_sessions
    where token_hash = p_token_hash for update;
  if not found or v_session.expires_at <= now() then raise exception 'Sesi tidak valid atau kedaluwarsa'; end if;
  select * into v_link from public.auto_links where id = v_session.auto_link_id for update;
  if not found or not v_link.is_published or coalesce(v_link.moderation_status,'active') <> 'active' or v_link.access_mode not in ('free_tags','choice') then
    raise exception 'Auto Link tidak aktif';
  end if;
  if not (v_session.tag1_completed and v_session.tag2_completed and v_session.tag3_completed) then
    raise exception 'Semua tahap belum selesai';
  end if;
  if v_session.redirected_at is not null then
    select count(*) into v_view_count
      from public.auto_link_view_events where auto_link_id = v_link.id;
    return jsonb_build_object('destination_url', v_link.destination_url,
      'counted', false, 'view_count', coalesce(v_view_count, 0), 'earned_amount', 0);
  end if;

  insert into public.auto_link_view_events(
    auto_link_id, owner_user_id, flow_session_id, visitor_key, view_date
  ) values (
    v_link.id, v_link.user_id, v_session.id, v_session.visitor_key, v_session.view_date
  ) on conflict (auto_link_id, visitor_key, view_date) do nothing
  returning id into v_event_id;

  if v_event_id is not null then
    select count(*) into v_view_number
      from public.auto_link_view_events where auto_link_id = v_link.id;
    v_view_count := v_view_number;
    select * into v_settings from public.auto_link_earning_settings where id = true;
    if not found then raise exception 'Pengaturan CPM belum tersedia'; end if;
    v_rate := case when v_view_number <= v_settings.early_view_limit
      then v_settings.early_rate_percent else v_settings.normal_rate_percent end;
    v_earning := floor((v_settings.cpm_amount::numeric * v_rate / 100) / 1000)::bigint;

    update public.auto_link_view_events
      set view_number = v_view_number, creator_earning = v_earning
      where id = v_event_id;
    update public.auto_links set click_count = click_count + 1, updated_at = now()
      where id = v_link.id;
    if v_earning > 0 then
      insert into public.wallet_accounts(user_id) values(v_link.user_id) on conflict(user_id) do nothing;
      update public.wallet_accounts
        set earning_balance = earning_balance + v_earning, updated_at = now()
        where user_id = v_link.user_id;
      insert into public.wallet_transactions(
        user_id, bucket, direction, amount, reference_type, reference_id, note
      ) values (
        v_link.user_id, 'earning', 'credit', v_earning,
        'auto_link_view', v_event_id,
        'Pendapatan Auto Link dari redirect valid #' || v_view_number
      );
    end if;
    v_counted := true;
  end if;

  update public.auto_link_flow_sessions set redirected_at = now() where id = v_session.id;
  if not v_counted then
    select count(*) into v_view_count
      from public.auto_link_view_events where auto_link_id = v_link.id;
  end if;
  return jsonb_build_object(
    'destination_url', v_link.destination_url,
    'counted', v_counted,
    'view_count', coalesce(v_view_count, 0),
    'earned_amount', v_earning
  );
end;
$$;

commit;
