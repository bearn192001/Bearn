-- BEARN NOTIFICATION CENTER
-- Run once after migrations 00..21. Notifications are created server-side by triggers.

create table if not exists public.announcement_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key(user_id, announcement_id)
);

alter table public.announcement_reads enable row level security;

drop policy if exists "announcement reads self select" on public.announcement_reads;
create policy "announcement reads self select" on public.announcement_reads
  for select to authenticated using(user_id = auth.uid());
drop policy if exists "announcement reads self insert" on public.announcement_reads;
create policy "announcement reads self insert" on public.announcement_reads
  for insert to authenticated with check(user_id = auth.uid());
drop policy if exists "announcement reads self update" on public.announcement_reads;
create policy "announcement reads self update" on public.announcement_reads
  for update to authenticated using(user_id = auth.uid()) with check(user_id = auth.uid());


-- Client permissions and safe deletion rules:
-- members may delete only their own notifications after they have read them.
grant select, update, delete on public.notifications to authenticated;
drop policy if exists "notifications self delete read" on public.notifications;
create policy "notifications self delete read" on public.notifications
  for delete to authenticated
  using (user_id = auth.uid() and read_at is not null);

grant select, insert, update on public.announcement_reads to authenticated;
grant select on public.announcements to authenticated;

create index if not exists notifications_user_unread_created_idx
  on public.notifications(user_id, read_at, created_at desc);
create index if not exists announcements_published_created_idx
  on public.announcements(is_published, published_at desc);

create or replace function public.bearn_create_notification(
  p_user_id uuid, p_title text, p_body text
) returns void
language plpgsql security definer set search_path=public
as $$
begin
  if p_user_id is null then return; end if;
  insert into public.notifications(user_id, title, body)
  values(p_user_id, left(coalesce(p_title, 'Notifikasi BEARN'), 180), left(coalesce(p_body, ''), 4000));
end;
$$;
revoke all on function public.bearn_create_notification(uuid,text,text) from public, anon, authenticated;

-- Paid orders notify the link owner and, when the buyer has an account, the buyer.
create or replace function public.bearn_notify_paid_link_order()
returns trigger language plpgsql security definer set search_path=public
as $$
declare
  v_owner uuid;
  v_title text;
  v_body text;
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    if tg_table_name = 'payment_link_orders' then
      select user_id, title into v_owner, v_title
      from public.payment_links where id = new.payment_link_id;
      v_body := 'Pembayaran untuk Payment Link ' || coalesce(v_title, '') || ' berhasil dikonfirmasi.';
    else
      select user_id, title into v_owner, v_title
      from public.auto_links where id = new.auto_link_id;
      v_body := 'Pembayaran untuk Auto Link ' || coalesce(v_title, '') || ' berhasil dikonfirmasi.';
    end if;
    perform public.bearn_create_notification(v_owner, 'Pembelian berhasil', v_body);
    if new.buyer_user_id is not null and new.buyer_user_id is distinct from v_owner then
      perform public.bearn_create_notification(new.buyer_user_id, 'Pembayaran berhasil', 'Pembayaran kamu telah berhasil dikonfirmasi.');
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists bearn_notify_payment_link_paid on public.payment_link_orders;
create trigger bearn_notify_payment_link_paid
after insert or update of status on public.payment_link_orders
for each row execute function public.bearn_notify_paid_link_order();
drop trigger if exists bearn_notify_auto_link_paid on public.auto_link_orders;
create trigger bearn_notify_auto_link_paid
after insert or update of status on public.auto_link_orders
for each row execute function public.bearn_notify_paid_link_order();

-- Notify users when withdrawal requests receive a meaningful status update.
create or replace function public.bearn_notify_withdraw_status()
returns trigger language plpgsql security definer set search_path=public
as $$
declare v_title text; v_body text;
begin
  if new.status is distinct from old.status and new.status in ('approved','rejected','paid','returned') then
    if new.status = 'paid' then
      v_title := 'Withdrawal berhasil';
      v_body := 'Penarikan sebesar Rp' || to_char(new.amount, 'FM999G999G999G999') || ' telah berhasil dibayarkan.';
    elsif new.status = 'returned' then
      v_title := 'Dana withdrawal dikembalikan';
      v_body := 'Dana withdrawal telah dikembalikan ke saldo kamu.';
    elsif new.status = 'approved' then
      v_title := 'Withdrawal disetujui';
      v_body := 'Permintaan penarikan kamu telah disetujui dan sedang diproses.';
    else
      v_title := 'Withdrawal ditolak';
      v_body := 'Permintaan penarikan kamu ditolak. Catatan: ' || coalesce(new.admin_note, 'Silakan periksa detail penarikan.');
    end if;
    perform public.bearn_create_notification(new.user_id, v_title, v_body);
  end if;
  return new;
end;
$$;
drop trigger if exists bearn_notify_withdraw_status_change on public.withdraw_requests;
create trigger bearn_notify_withdraw_status_change
after update of status on public.withdraw_requests
for each row execute function public.bearn_notify_withdraw_status();

-- Other wallet activity (including Auto Link view/earning credits) is surfaced too.
-- Paid link orders are excluded because their dedicated trigger already creates a clearer notice.
create or replace function public.bearn_notify_wallet_activity()
returns trigger language plpgsql security definer set search_path=public
as $$
declare v_title text; v_body text;
begin
  if coalesce(new.reference_type, '') not in ('payment_link_order','auto_link_order') then
    if new.direction = 'credit' then
      v_title := 'Saldo bertambah';
      v_body := 'Saldo kamu bertambah Rp' || to_char(new.amount, 'FM999G999G999G999') || '. ' || coalesce(new.note, '');
    else
      v_title := 'Aktivitas saldo';
      v_body := 'Saldo kamu berkurang Rp' || to_char(new.amount, 'FM999G999G999G999') || '. ' || coalesce(new.note, '');
    end if;
    perform public.bearn_create_notification(new.user_id, v_title, v_body);
  end if;
  return new;
end;
$$;
drop trigger if exists bearn_notify_wallet_transaction on public.wallet_transactions;
create trigger bearn_notify_wallet_transaction
after insert on public.wallet_transactions
for each row execute function public.bearn_notify_wallet_activity();

-- Published announcements are counted as unread per user by announcement_reads.
-- No bulk notification rows are needed for every member.


-- Exact unread count for the navbar badge; avoids PostgREST row limits.
create or replace function public.bearn_unread_notification_count()
returns bigint
language sql
stable
security invoker
set search_path = public
as $$
  select
    (select count(*) from public.notifications n
      where n.user_id = auth.uid() and n.read_at is null)
    +
    (select count(*) from public.announcements a
      where a.is_published = true
        and not exists (
          select 1 from public.announcement_reads r
          where r.user_id = auth.uid() and r.announcement_id = a.id
        ));
$$;
revoke all on function public.bearn_unread_notification_count() from public, anon;
grant execute on function public.bearn_unread_notification_count() to authenticated;


-- LOGIN ANNOUNCEMENT POPUP: repeat the latest published announcement every 24 hours
-- after the member acknowledges it. A newly published announcement appears immediately.
create table if not exists public.announcement_prompt_acknowledgements (
  user_id uuid not null references auth.users(id) on delete cascade,
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  acknowledged_at timestamptz not null default now(),
  primary key (user_id, announcement_id)
);

alter table public.announcement_prompt_acknowledgements enable row level security;
drop policy if exists "announcement prompt ack self select" on public.announcement_prompt_acknowledgements;
create policy "announcement prompt ack self select"
  on public.announcement_prompt_acknowledgements
  for select to authenticated using (user_id = auth.uid());
revoke all on public.announcement_prompt_acknowledgements from anon, authenticated;
grant select on public.announcement_prompt_acknowledgements to authenticated;

create or replace function public.get_login_announcement()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_announcement public.announcements%rowtype;
  v_acknowledged_at timestamptz;
begin
  if v_uid is null then
    return null;
  end if;

  select * into v_announcement
  from public.announcements
  where is_published = true
  order by coalesce(published_at, created_at) desc, created_at desc
  limit 1;

  if not found then
    return null;
  end if;

  select acknowledged_at into v_acknowledged_at
  from public.announcement_prompt_acknowledgements
  where user_id = v_uid and announcement_id = v_announcement.id;

  if v_acknowledged_at is not null and v_acknowledged_at > now() - interval '24 hours' then
    return null;
  end if;

  return jsonb_build_object(
    'id', v_announcement.id,
    'title', v_announcement.title,
    'body', v_announcement.body,
    'published_at', coalesce(v_announcement.published_at, v_announcement.created_at)
  );
end;
$$;

create or replace function public.acknowledge_login_announcement(p_announcement_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Silakan login terlebih dahulu.';
  end if;

  if not exists (
    select 1 from public.announcements
    where id = p_announcement_id and is_published = true
  ) then
    raise exception 'Pengumuman tidak ditemukan atau sudah tidak aktif.';
  end if;

  insert into public.announcement_prompt_acknowledgements(user_id, announcement_id, acknowledged_at)
  values (v_uid, p_announcement_id, now())
  on conflict (user_id, announcement_id)
  do update set acknowledged_at = excluded.acknowledged_at;

  -- Also clear the regular announcement unread marker for this member.
  insert into public.announcement_reads(user_id, announcement_id, read_at)
  values (v_uid, p_announcement_id, now())
  on conflict (user_id, announcement_id)
  do update set read_at = excluded.read_at;

  return jsonb_build_object('success', true, 'acknowledged_at', now());
end;
$$;

revoke all on function public.get_login_announcement() from public, anon;
revoke all on function public.acknowledge_login_announcement(uuid) from public, anon;
grant execute on function public.get_login_announcement() to authenticated;
grant execute on function public.acknowledge_login_announcement(uuid) to authenticated;
