-- ADMIN ANNOUNCEMENTS + USER NOTIFICATIONS.
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  is_published boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.announcements enable row level security;
alter table public.notifications enable row level security;

drop policy if exists "published announcements public" on public.announcements;
create policy "published announcements public" on public.announcements
  for select using (is_published = true);
drop policy if exists "notifications self read" on public.notifications;
create policy "notifications self read" on public.notifications
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "notifications self update" on public.notifications;
create policy "notifications self update" on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "notifications self delete read" on public.notifications;
create policy "notifications self delete read" on public.notifications
  for delete to authenticated using (user_id = auth.uid() and read_at is not null);

-- Members may only read, mark read, and delete notifications that are already read.
-- Notification creation is performed by trusted SECURITY DEFINER database functions.
revoke insert, update, delete on public.notifications from anon, authenticated;
grant select, delete on public.notifications to authenticated;
grant update(read_at) on public.notifications to authenticated;
grant select on public.announcements to authenticated;
create table if not exists public.announcement_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, announcement_id)
);
alter table public.announcement_reads enable row level security;
drop policy if exists "announcement reads self select" on public.announcement_reads;
create policy "announcement reads self select" on public.announcement_reads
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "announcement reads self insert" on public.announcement_reads;
create policy "announcement reads self insert" on public.announcement_reads
  for insert to authenticated with check (user_id = auth.uid() and exists (select 1 from public.announcements a where a.id = announcement_id and a.is_published = true));
grant select, insert on public.announcement_reads to authenticated;

create or replace function public.get_my_unread_notification_count()
returns integer language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_count integer;
begin
  if v_uid is null then raise exception 'Silakan login terlebih dahulu.'; end if;
  select (select count(*) from public.notifications n where n.user_id=v_uid and n.read_at is null)
       + (select count(*) from public.announcements a where a.is_published=true
          and not exists (select 1 from public.announcement_reads ar where ar.user_id=v_uid and ar.announcement_id=a.id))
    into v_count;
  return coalesce(v_count,0);
end;
$$;

create or replace function public.mark_announcement_read(p_announcement_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Silakan login terlebih dahulu.'; end if;
  insert into public.announcement_reads(user_id,announcement_id)
  select v_uid,a.id from public.announcements a where a.id=p_announcement_id and a.is_published=true
  on conflict(user_id,announcement_id) do nothing;
  if not found then
    if not exists(select 1 from public.announcements where id=p_announcement_id and is_published=true) then
      raise exception 'Pengumuman tidak ditemukan atau belum diterbitkan.';
    end if;
  end if;
  return jsonb_build_object('announcement_id',p_announcement_id,'read',true);
end;
$$;

create or replace function public.mark_all_notifications_read()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_updated integer := 0; v_announcements integer := 0;
begin
  if v_uid is null then raise exception 'Silakan login terlebih dahulu.'; end if;
  update public.notifications set read_at=now() where user_id=v_uid and read_at is null;
  get diagnostics v_updated = row_count;
  insert into public.announcement_reads(user_id,announcement_id)
  select v_uid,a.id from public.announcements a where a.is_published=true
  on conflict(user_id,announcement_id) do nothing;
  get diagnostics v_announcements = row_count;
  return jsonb_build_object('notifications_marked',v_updated,'announcements_marked',v_announcements);
end;
$$;
revoke all on function public.get_my_unread_notification_count() from public;
revoke all on function public.mark_announcement_read(uuid) from public;
revoke all on function public.mark_all_notifications_read() from public;
grant execute on function public.get_my_unread_notification_count() to authenticated;
grant execute on function public.mark_announcement_read(uuid) to authenticated;
grant execute on function public.mark_all_notifications_read() to authenticated;

