-- BEARN MASTER SQL — generated from the numbered domain migrations.
-- Run once in Supabase SQL Editor, in this exact order.


-- ===== 00_auth_profiles.sql =====
-- BEARN AUTH & PROFILE. Authentication is managed by Supabase Auth (auth.users).
create table if not exists public.profiles (user_id uuid primary key references auth.users(id) on delete cascade, full_name text, username text unique, avatar_url text, role text not null default 'member' check(role in ('member','admin')), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table public.profiles enable row level security;
drop policy if exists "profiles read self" on public.profiles;
create policy "profiles read self" on public.profiles for select to authenticated using(user_id=auth.uid());
drop policy if exists "profiles update self" on public.profiles;
create policy "profiles update self" on public.profiles for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
declare v_username text; v_full_name text;
begin
  v_username := nullif(lower(trim(coalesce(new.raw_user_meta_data->>'username',''))),'');
  v_full_name := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'),''),v_username,'');
  insert into public.profiles(user_id,full_name,username) values(new.id,v_full_name,v_username)
  on conflict(user_id) do update set full_name=excluded.full_name, username=coalesce(excluded.username,public.profiles.username), updated_at=now();
  insert into public.wallet_accounts(user_id) values(new.id) on conflict(user_id) do nothing;
  return new;
end; $$;

-- Prevent a member from promoting their own profile to admin through the public API.
create or replace function public.prevent_profile_role_escalation()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.role is distinct from old.role and auth.uid() = old.user_id then
    raise exception 'Role changes must be performed by a trusted administrator.';
  end if;
  return new;
end;
$$;
drop trigger if exists prevent_profile_role_escalation on public.profiles;
create trigger prevent_profile_role_escalation before update on public.profiles for each row execute function public.prevent_profile_role_escalation();


-- ===== 01_wallet_transactions.sql =====
-- WALLET: topup and creator earnings are separate buckets.
create table if not exists public.wallet_accounts(user_id uuid primary key references auth.users(id) on delete cascade, topup_balance bigint not null default 0 check(topup_balance>=0), earning_balance bigint not null default 0 check(earning_balance>=0), updated_at timestamptz not null default now());
create table if not exists public.wallet_transactions(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, bucket text not null check(bucket in ('topup','earning')), direction text not null check(direction in ('credit','debit')), amount bigint not null check(amount>0), reference_type text, reference_id uuid, note text, created_at timestamptz not null default now());
alter table public.wallet_accounts enable row level security; alter table public.wallet_transactions enable row level security;
create policy "wallet read self" on public.wallet_accounts for select to authenticated using(user_id=auth.uid()); create policy "transactions read self" on public.wallet_transactions for select to authenticated using(user_id=auth.uid());

-- Create the profile + wallet row automatically for new Supabase Auth users.
drop trigger if exists on_auth_user_created_bearn on auth.users;
create trigger on_auth_user_created_bearn after insert on auth.users for each row execute function public.handle_new_user();


-- ===== 02_auto_links.sql =====
-- AUTO LINK. The destination is only used by the controlled redirect endpoint.
create table if not exists public.auto_links(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, title text not null, slug text not null unique, destination_url text not null, is_published boolean not null default false, click_count bigint not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), constraint auto_links_https check(destination_url ~ '^https?://'));
alter table public.auto_links enable row level security; create policy "auto links public read published" on public.auto_links for select using(is_published=true or auth.uid()=user_id); create policy "auto links owner insert" on public.auto_links for insert to authenticated with check(user_id=auth.uid()); create policy "auto links owner update" on public.auto_links for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid()); create policy "auto links owner delete" on public.auto_links for delete to authenticated using(user_id=auth.uid());


-- ===== 03_payment_links.sql =====
-- PAYMENT LINK. Gateway fields intentionally remain pending until provider is chosen.
create or replace function public.payment_link_fee_for_price(p_price bigint)
returns bigint language sql immutable strict as $$
  select round(p_price * case when p_price < 10000 then 0.30 when p_price <= 30000 then 0.20 else 0.15 end)::bigint;
$$;
create table if not exists public.payment_links(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, title text not null, description text, slug text not null unique, price bigint not null check(price>=1000), platform_fee bigint generated always as (public.payment_link_fee_for_price(price)) stored, creator_net bigint generated always as (price-public.payment_link_fee_for_price(price)) stored, is_active boolean not null default true, created_at timestamptz not null default now());
create table if not exists public.payment_link_orders(id uuid primary key default gen_random_uuid(), payment_link_id uuid not null references public.payment_links(id), buyer_user_id uuid references auth.users(id), buyer_email text, gross_amount bigint not null, platform_fee bigint not null, creator_net bigint not null, status text not null default 'pending' check(status in ('pending','paid','failed','expired','refunded')), provider text, provider_reference text, paid_at timestamptz, created_at timestamptz not null default now());
alter table public.payment_links enable row level security; alter table public.payment_link_orders enable row level security; create policy "payment links public read active" on public.payment_links for select using(is_active=true or auth.uid()=user_id); create policy "payment links owner insert" on public.payment_links for insert to authenticated with check(user_id=auth.uid()); create policy "payment links owner update" on public.payment_links for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid()); create policy "orders buyer read" on public.payment_link_orders for select to authenticated using(buyer_user_id=auth.uid());


-- ===== 04_vip_legacy.sql =====
-- VIP retained only as a legacy/optional entitlement table; no VIP menu is exposed in BEARN UI.
create table if not exists public.vip_memberships(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, status text not null default 'inactive' check(status in ('inactive','active','expired','cancelled')), starts_at timestamptz, expires_at timestamptz, created_at timestamptz not null default now()); alter table public.vip_memberships enable row level security; create policy "vip self read" on public.vip_memberships for select to authenticated using(user_id=auth.uid());


-- ===== 05_endorse.sql =====
-- ENDORSE requests and admin decision.
create table if not exists public.endorse_requests(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, title text not null, description text, image_url text, target_url text, budget bigint, status text not null default 'pending' check(status in ('pending','reviewing','approved','rejected','completed')), admin_note text, created_at timestamptz not null default now()); alter table public.endorse_requests enable row level security; create policy "endorse owner read" on public.endorse_requests for select to authenticated using(user_id=auth.uid()); create policy "endorse owner create" on public.endorse_requests for insert to authenticated with check(user_id=auth.uid());


-- ===== 06_announcements_notifications.sql =====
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

-- ===== 07_withdraw_chat_referral.sql =====
-- WITHDRAW, SUPPORT CHAT AND REFERRAL.
create table if not exists public.withdraw_requests(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, amount bigint not null check(amount>=10000), destination_name text not null, destination_account text not null, status text not null default 'pending' check(status in ('pending','approved','rejected','paid')), admin_note text, created_at timestamptz not null default now()); create table if not exists public.support_threads(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, subject text, status text not null default 'open' check(status in ('open','closed')), created_at timestamptz not null default now()); create table if not exists public.support_messages(id uuid primary key default gen_random_uuid(), thread_id uuid not null references public.support_threads(id) on delete cascade, sender_id uuid not null references auth.users(id), message text not null, created_at timestamptz not null default now()); create table if not exists public.referrals(id uuid primary key default gen_random_uuid(), referrer_id uuid not null references auth.users(id) on delete cascade, referred_user_id uuid unique references auth.users(id) on delete set null, referral_code text not null, status text not null default 'pending' check(status in ('pending','qualified','rewarded','rejected')), reward_amount bigint not null default 0, created_at timestamptz not null default now()); alter table public.withdraw_requests enable row level security; alter table public.support_threads enable row level security; alter table public.support_messages enable row level security; alter table public.referrals enable row level security; create policy "withdraw self read" on public.withdraw_requests for select to authenticated using(user_id=auth.uid()); create policy "withdraw self insert" on public.withdraw_requests for insert to authenticated with check(user_id=auth.uid()); create policy "support self read" on public.support_threads for select to authenticated using(user_id=auth.uid()); create policy "support self create" on public.support_threads for insert to authenticated with check(user_id=auth.uid()); create policy "referrals self read" on public.referrals for select to authenticated using(referrer_id=auth.uid());


-- ===== 08_link_sales_checkout.sql =====

-- BEARN FLOW + SALES MIGRATION (08)
-- Apply after 00..07. Payment confirmation must be performed by a trusted
-- server webhook using the Supabase service role. Never expose service role in browser.
alter table public.auto_links
  add column if not exists access_mode text not null default 'free_tags'
    check (access_mode in ('instant','free_tags','paid_direct','choice')),
  add column if not exists price bigint not null default 0 check(price >= 0);
alter table public.auto_links
  add column if not exists password_enabled boolean not null default false,
  add column if not exists password_salt text,
  add column if not exists password_hash text;
alter table public.auto_links
  add constraint auto_links_password_record_check
  check ((password_enabled = false and password_salt is null and password_hash is null)
    or (password_enabled = true and password_salt is not null and password_hash is not null
      and password_salt ~ '^[a-f0-9]{32}$' and password_hash ~ '^[a-f0-9]{64}$'));

create table if not exists public.auto_link_orders (
  id uuid primary key default gen_random_uuid(),
  auto_link_id uuid not null references public.auto_links(id) on delete restrict,
  buyer_user_id uuid references auth.users(id) on delete set null,
  buyer_email text,
  gross_amount bigint not null default 2500,
  buyer_total_amount bigint not null default 2500,
  creator_net bigint not null default 2000 check(creator_net>=0),
  status text not null default 'pending' check(status in ('pending','paid','failed','expired','refunded')),
  provider text,
  provider_reference text unique,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.auto_link_orders enable row level security;
alter table public.payment_link_orders
  add column if not exists checkout_reference text unique;

drop policy if exists "auto orders buyer read" on public.auto_link_orders;
create policy "auto orders buyer read" on public.auto_link_orders
  for select to authenticated using(buyer_user_id=auth.uid());
drop policy if exists "auto orders owner read" on public.auto_link_orders;
create policy "auto orders owner read" on public.auto_link_orders
  for select to authenticated using(exists(
    select 1 from public.auto_links a
    where a.id=auto_link_orders.auto_link_id and a.user_id=auth.uid()
  ));
drop policy if exists "payment orders seller read" on public.payment_link_orders;
create policy "payment orders seller read" on public.payment_link_orders
  for select to authenticated using(exists(
    select 1 from public.payment_links p
    where p.id=payment_link_orders.payment_link_id and p.user_id=auth.uid()
  ));

-- Only trusted server-side code should create/mark orders paid. No client insert/update policies.
revoke insert, update, delete on public.auto_link_orders from anon, authenticated;
revoke insert, update, delete on public.payment_link_orders from anon, authenticated;

create or replace function public.credit_paid_link_order()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
declare
  v_owner uuid;
  v_amount bigint;
  v_ref_type text;
begin
  if new.status='paid' and (tg_op='INSERT' or old.status is distinct from 'paid') then
    if tg_table_name='payment_link_orders' then
      select user_id into v_owner from public.payment_links where id=new.payment_link_id;
      v_amount := new.creator_net;
      v_ref_type := 'payment_link_order';
    else
      select user_id into v_owner from public.auto_links where id=new.auto_link_id;
      v_amount := new.creator_net;
      v_ref_type := 'auto_link_order';
    end if;

    if v_owner is null then raise exception 'Link owner not found'; end if;
    insert into public.wallet_accounts(user_id) values(v_owner) on conflict(user_id) do nothing;
    if not exists(select 1 from public.wallet_transactions
                  where reference_type=v_ref_type and reference_id=new.id and direction='credit') then
      update public.wallet_accounts
        set earning_balance=earning_balance+v_amount, updated_at=now()
        where user_id=v_owner;
      insert into public.wallet_transactions(user_id,bucket,direction,amount,reference_type,reference_id,note)
      values(v_owner,'earning','credit',v_amount,v_ref_type,new.id,'Pendapatan link terverifikasi');
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists credit_payment_link_order on public.payment_link_orders;
create trigger credit_payment_link_order
after insert or update of status on public.payment_link_orders
for each row execute function public.credit_paid_link_order();

drop trigger if exists credit_auto_link_order on public.auto_link_orders;
create trigger credit_auto_link_order
after insert or update of status on public.auto_link_orders
for each row execute function public.credit_paid_link_order();

-- Owner-only per-link sales report.
create or replace function public.get_my_link_sales()
returns table(link_type text, link_id uuid, paid_count bigint, gross_total bigint, creator_total bigint)
language sql stable security invoker
set search_path=public
as $$
  select 'payment'::text, p.id, count(o.id) filter(where o.status='paid'),
         coalesce(sum(o.gross_amount) filter(where o.status='paid'),0)::bigint,
         coalesce(sum(o.creator_net) filter(where o.status='paid'),0)::bigint
  from public.payment_links p left join public.payment_link_orders o on o.payment_link_id=p.id
  where p.user_id=auth.uid() group by p.id
  union all
  select 'auto'::text, a.id, count(o.id) filter(where o.status='paid'),
         coalesce(sum(o.gross_amount) filter(where o.status='paid'),0)::bigint,
         coalesce(sum(o.creator_net) filter(where o.status='paid'),0)::bigint
  from public.auto_links a left join public.auto_link_orders o on o.auto_link_id=a.id
  where a.user_id=auth.uid() group by a.id;
$$;
grant execute on function public.get_my_link_sales() to authenticated;

create or replace function public.get_dashboard_metrics()
returns jsonb
language plpgsql stable security invoker
set search_path=public
as $$
declare v_uid uuid := auth.uid(); result jsonb;
begin
 if v_uid is null then raise exception 'Authentication required'; end if;
 select jsonb_build_object(
  'auto_link_count',(select count(*) from public.auto_links where user_id=v_uid),
  'payment_link_count',(select count(*) from public.payment_links where user_id=v_uid),
  'payment_link_paid_count',(select count(*) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid'),
  'auto_link_paid_count',(select count(*) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid'),
  'payment_link_revenue',(select coalesce(sum(o.creator_net),0) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid'),
  'auto_link_revenue',(select coalesce(sum(o.creator_net),0) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid'),
  'sales_today',(
    (select count(*) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid' and o.paid_at::date=current_date)
    +(select count(*) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid' and o.paid_at::date=current_date)
  ),
  'sales_total',(
    (select count(*) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid')
    +(select count(*) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid')
  )
 ) into result;
 return result;
end;
$$;
grant execute on function public.get_dashboard_metrics() to authenticated;

-- ===== 10_auto_link_tracking.sql =====
-- BEARN MIGRATION 10: SERVER-VERIFIED AUTO LINK FLOW, UNIQUE VIEWS AND EARNINGS.
-- Apply after 00..09. Cloudflare Pages Functions require SUPABASE_URL and
-- SUPABASE_SERVICE_ROLE_KEY environment secrets. Never expose the service key in browser JS.

-- 1) Hide the actual destination URL from public/browser SELECTs.
-- The redirect endpoint reads it only inside a trusted SQL function.
revoke all privileges on table public.auto_links from anon, authenticated;
grant select (id, user_id, title, slug, is_published, click_count, created_at, updated_at, access_mode, price)
  on table public.auto_links to anon, authenticated;
grant insert (user_id, title, slug, destination_url, is_published, access_mode, price, password_enabled, password_salt, password_hash)
  on table public.auto_links to authenticated;
grant update (title, destination_url, is_published, access_mode, price, updated_at)
  on table public.auto_links to authenticated;
grant delete on table public.auto_links to authenticated;

-- 2) Correct the direct Auto Link sale split for new orders.
-- Buyer pays Rp2,500; owner receives Rp2,000; BEARN receives Rp500.
alter table public.auto_link_orders
  add column if not exists platform_fee bigint;
update public.auto_link_orders
  set platform_fee = gross_amount - creator_net
  where platform_fee is null;
alter table public.auto_link_orders alter column gross_amount set default 2500;
alter table public.auto_link_orders alter column creator_net set default 2000;
alter table public.auto_link_orders alter column platform_fee set default 500;
alter table public.auto_link_orders alter column platform_fee set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'auto_link_order_fee_balance_check'
      and conrelid = 'public.auto_link_orders'::regclass
  ) then
    alter table public.auto_link_orders
      add constraint auto_link_order_fee_balance_check
      check (platform_fee >= 0 and creator_net + platform_fee = gross_amount);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'auto_link_buyer_total_amount_check'
      and conrelid = 'public.auto_link_orders'::regclass
  ) then
    alter table public.auto_link_orders
      add constraint auto_link_buyer_total_amount_check
      check (buyer_total_amount >= gross_amount);
  end if;
end $$;

create or replace function public.set_auto_link_order_amounts()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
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
drop trigger if exists set_auto_link_order_amounts_before_insert on public.auto_link_orders;
create trigger set_auto_link_order_amounts_before_insert
before insert on public.auto_link_orders
for each row execute function public.set_auto_link_order_amounts();

-- Payment Link fee is always calculated from the current link price, not client values.
create or replace function public.set_payment_link_order_amounts()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_price bigint;
begin
  select price into v_price from public.payment_links where id = new.payment_link_id;
  if v_price is null then raise exception 'Payment Link tidak ditemukan'; end if;
  new.gross_amount := v_price;
  new.platform_fee := public.payment_link_fee_for_price(v_price);
  new.creator_net := v_price - new.platform_fee;
  return new;
end;
$$;
drop trigger if exists set_payment_link_order_amounts_before_insert on public.payment_link_orders;
create trigger set_payment_link_order_amounts_before_insert
before insert on public.payment_link_orders
for each row execute function public.set_payment_link_order_amounts();

-- 3) Server-created flow sessions. Raw tokens never enter the database.
create table if not exists public.auto_link_flow_sessions (
  id uuid primary key default gen_random_uuid(),
  auto_link_id uuid not null references public.auto_links(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  visitor_key text not null check (visitor_key ~ '^[a-f0-9]{64}$'),
  view_date date not null default current_date,
  tag1_completed boolean not null default false,
  tag2_completed boolean not null default false,
  tag3_completed boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '1 hour'),
  redirected_at timestamptz
);
create index if not exists auto_link_flow_sessions_link_created_idx
  on public.auto_link_flow_sessions(auto_link_id, created_at desc);

-- 4) One valid view per link / visitor fingerprint / calendar day.
create table if not exists public.auto_link_view_events (
  id uuid primary key default gen_random_uuid(),
  auto_link_id uuid not null references public.auto_links(id) on delete restrict,
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  flow_session_id uuid not null unique references public.auto_link_flow_sessions(id) on delete restrict,
  visitor_key text not null check (visitor_key ~ '^[a-f0-9]{64}$'),
  view_date date not null,
  view_number bigint not null default 0,
  creator_earning bigint not null default 0 check (creator_earning >= 0),
  created_at timestamptz not null default now(),
  unique (auto_link_id, visitor_key, view_date)
);
create index if not exists auto_link_view_events_owner_created_idx
  on public.auto_link_view_events(owner_user_id, created_at desc);
alter table public.auto_link_flow_sessions enable row level security;
alter table public.auto_link_view_events enable row level security;
drop policy if exists "auto link view events owner read" on public.auto_link_view_events;
create policy "auto link view events owner read" on public.auto_link_view_events
  for select to authenticated using (owner_user_id = auth.uid());
revoke all privileges on table public.auto_link_flow_sessions from anon, authenticated;
revoke insert, update, delete on table public.auto_link_view_events from anon, authenticated;
grant select on table public.auto_link_view_events to authenticated;

-- 5) Editable CPM settings. Initial interpretation: Rp120,000 / 1,000 views;
-- 50% payout for views 1-1,000, then 100% from view 1,001 onward.
create table if not exists public.auto_link_earning_settings (
  id boolean primary key default true check (id),
  cpm_amount bigint not null default 120000 check (cpm_amount >= 0),
  early_rate_percent integer not null default 50 check (early_rate_percent between 0 and 100),
  early_view_limit bigint not null default 1000 check (early_view_limit >= 0),
  normal_rate_percent integer not null default 100 check (normal_rate_percent between 0 and 100),
  updated_at timestamptz not null default now()
);
insert into public.auto_link_earning_settings(id) values(true) on conflict(id) do nothing;
alter table public.auto_link_earning_settings enable row level security;
revoke all privileges on table public.auto_link_earning_settings from anon, authenticated;

-- 6) Create a flow only for an active free Auto Link.
create or replace function public.bearn_start_auto_flow(p_slug text, p_token_hash text, p_visitor_key text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare v_link_id uuid;
begin
  if p_token_hash !~ '^[a-f0-9]{64}$' or p_visitor_key !~ '^[a-f0-9]{64}$' then
    raise exception 'Token sesi tidak valid';
  end if;
  select id into v_link_id from public.auto_links
    where slug = p_slug and is_published = true and access_mode in ('free_tags','choice');
  if v_link_id is null then raise exception 'Auto Link gratis tidak ditemukan atau tidak aktif'; end if;
  insert into public.auto_link_flow_sessions(auto_link_id, token_hash, visitor_key, view_date)
    values(v_link_id, p_token_hash, p_visitor_key, current_date);
  return true;
end;
$$;

-- 7) Record tag stages in server storage and enforce the 1 -> 2 -> 3 sequence.
create or replace function public.bearn_complete_auto_flow_stage(p_token_hash text, p_stage integer)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare v_session public.auto_link_flow_sessions%rowtype;
begin
  if p_stage not between 1 and 3 then return false; end if;
  select * into v_session from public.auto_link_flow_sessions
    where token_hash = p_token_hash for update;
  if not found or v_session.expires_at <= now() or v_session.redirected_at is not null then return false; end if;
  if p_stage = 1 then
    update public.auto_link_flow_sessions set tag1_completed = true where id = v_session.id;
  elsif p_stage = 2 then
    if not v_session.tag1_completed then return false; end if;
    update public.auto_link_flow_sessions set tag2_completed = true where id = v_session.id;
  elsif p_stage = 3 then
    if not v_session.tag1_completed or not v_session.tag2_completed then return false; end if;
    update public.auto_link_flow_sessions set tag3_completed = true where id = v_session.id;
  end if;
  return true;
end;
$$;

create or replace function public.bearn_get_auto_flow_status(p_token_hash text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_session public.auto_link_flow_sessions%rowtype;
begin
  select * into v_session from public.auto_link_flow_sessions where token_hash = p_token_hash;
  if not found or v_session.expires_at <= now() then
    return jsonb_build_object('valid', false, 'tag1', false, 'tag2', false, 'tag3', false);
  end if;
  return jsonb_build_object(
    'valid', true,
    'tag1', v_session.tag1_completed,
    'tag2', v_session.tag2_completed,
    'tag3', v_session.tag3_completed,
    'expires_at', v_session.expires_at,
    'redirected', v_session.redirected_at is not null
  );
end;
$$;

-- 8) Issue the destination URL only after all stages are recorded server-side.
-- The DB transaction counts/credits at most one visitor per link per day.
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
  if not found or not v_link.is_published or v_link.access_mode not in ('free_tags','choice') then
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

-- These RPCs are callable only by the Cloudflare Pages server using the service role.
revoke all on function public.bearn_start_auto_flow(text,text,text) from public, anon, authenticated;
revoke all on function public.bearn_complete_auto_flow_stage(text,integer) from public, anon, authenticated;
revoke all on function public.bearn_get_auto_flow_status(text) from public, anon, authenticated;
revoke all on function public.bearn_finalize_auto_flow(text) from public, anon, authenticated;
grant execute on function public.bearn_start_auto_flow(text,text,text) to service_role;
grant execute on function public.bearn_complete_auto_flow_stage(text,integer) to service_role;
grant execute on function public.bearn_get_auto_flow_status(text) to service_role;
grant execute on function public.bearn_finalize_auto_flow(text) to service_role;

-- 9) Extend dashboard metrics with successful free Auto Link redirect counts and earnings.
create or replace function public.get_dashboard_metrics()
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare v_uid uuid := auth.uid(); result jsonb;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  select jsonb_build_object(
    'auto_link_count', (select count(*) from public.auto_links where user_id=v_uid),
    'payment_link_count', (select count(*) from public.payment_links where user_id=v_uid),
    'payment_link_paid_count', (select count(*) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid'),
    'auto_link_paid_count', (select count(*) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid'),
    'payment_link_revenue', (select coalesce(sum(o.creator_net),0) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid'),
    'auto_link_revenue', (select coalesce(sum(o.creator_net),0) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid'),
    'auto_link_view_count', (select count(*) from public.auto_link_view_events where owner_user_id=v_uid),
    'auto_link_view_revenue', (select coalesce(sum(creator_earning),0) from public.auto_link_view_events where owner_user_id=v_uid),
    'auto_link_view_today', (select count(*) from public.auto_link_view_events where owner_user_id=v_uid and created_at::date=current_date),
    'auto_link_view_revenue_today', (select coalesce(sum(creator_earning),0) from public.auto_link_view_events where owner_user_id=v_uid and created_at::date=current_date),
    'sales_today', (
      (select count(*) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid' and o.paid_at::date=current_date)
      + (select count(*) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid' and o.paid_at::date=current_date)
    ),
    'sales_total', (
      (select count(*) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid')
      + (select count(*) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid')
    )
  ) into result;
  return result;
end;
$$;
grant execute on function public.get_dashboard_metrics() to authenticated;

-- NOTE: Existing paid Auto Link orders are kept as historical records. The new
-- Rp2,000 / Rp500 split applies to new order inserts; no existing wallet balance
-- is silently rewritten by this migration.


-- BEARN MIGRATION 11: DASHBOARD PERIODS, DAILY SERIES, AND NET REPORTS.
-- Replaces the previous 7-day-only dashboard RPC. Run after migrations 00..10.
-- All figures are owner-scoped and use creator_net / creator_earning (net earnings).

drop function if exists public.get_dashboard_metrics();
create or replace function public.get_dashboard_metrics(p_period_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_days integer := coalesce(p_period_days, 7);
  v_start date;
  v_prev_start date;
  v_auto_daily jsonb;
  v_payment_daily jsonb;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if v_days not in (7, 15, 30, 90, 365) then
    raise exception 'Unsupported dashboard period';
  end if;

  v_start := current_date - (v_days - 1);
  v_prev_start := v_start - v_days;

  select coalesce(jsonb_agg(jsonb_build_object(
      'day', to_char(d.day, 'YYYY-MM-DD'),
      'views', coalesce(v.views, 0),
      'sales', coalesce(s.sales, 0),
      'revenue', coalesce(v.earnings, 0) + coalesce(s.earnings, 0)
    ) order by d.day), '[]'::jsonb)
    into v_auto_daily
  from generate_series(v_start, current_date, interval '1 day') as d(day)
  left join lateral (
    select count(*)::bigint as views, coalesce(sum(e.creator_earning), 0)::bigint as earnings
    from public.auto_link_view_events e
    where e.owner_user_id = v_uid
      and e.created_at >= d.day::date
      and e.created_at < (d.day::date + 1)
  ) v on true
  left join lateral (
    select count(*)::bigint as sales, coalesce(sum(o.creator_net), 0)::bigint as earnings
    from public.auto_link_orders o
    join public.auto_links a on a.id = o.auto_link_id
    where a.user_id = v_uid and o.status = 'paid'
      and coalesce(o.paid_at, o.created_at) >= d.day::date
      and coalesce(o.paid_at, o.created_at) < (d.day::date + 1)
  ) s on true;

  select coalesce(jsonb_agg(jsonb_build_object(
      'day', to_char(d.day, 'YYYY-MM-DD'),
      'sales', coalesce(s.sales, 0),
      'revenue', coalesce(s.earnings, 0)
    ) order by d.day), '[]'::jsonb)
    into v_payment_daily
  from generate_series(v_start, current_date, interval '1 day') as d(day)
  left join lateral (
    select count(*)::bigint as sales, coalesce(sum(o.creator_net), 0)::bigint as earnings
    from public.payment_link_orders o
    join public.payment_links p on p.id = o.payment_link_id
    where p.user_id = v_uid and o.status = 'paid'
      and coalesce(o.paid_at, o.created_at) >= d.day::date
      and coalesce(o.paid_at, o.created_at) < (d.day::date + 1)
  ) s on true;

  select jsonb_build_object(
    'period_days', v_days,
    'period_start', to_char(v_start, 'YYYY-MM-DD'),
    'period_end', to_char(current_date, 'YYYY-MM-DD'),
    'auto_link_count', (select count(*) from public.auto_links where user_id = v_uid),
    'payment_link_count', (select count(*) from public.payment_links where user_id = v_uid),
    'auto_link_view_count', (select count(*) from public.auto_link_view_events where owner_user_id = v_uid),
    'auto_link_view_revenue', (select coalesce(sum(creator_earning), 0) from public.auto_link_view_events where owner_user_id = v_uid),
    'auto_link_paid_count', (select count(*) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid'),
    'auto_link_revenue', (select coalesce(sum(o.creator_net), 0) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid'),
    'auto_link_total_revenue',
      (select coalesce(sum(creator_earning), 0) from public.auto_link_view_events where owner_user_id=v_uid)
      + (select coalesce(sum(o.creator_net), 0) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid'),
    'payment_link_paid_count', (select count(*) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid'),
    'payment_link_revenue', (select coalesce(sum(o.creator_net), 0) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid'),
    'payment_link_platform_fee', (select coalesce(sum(o.platform_fee), 0) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid'),
    'auto_link_new_period', (select count(*) from public.auto_links where user_id=v_uid and created_at >= v_start and created_at < current_date + 1),
    'auto_link_new_prev_period', (select count(*) from public.auto_links where user_id=v_uid and created_at >= v_prev_start and created_at < v_start),
    'auto_link_views_period', (select count(*) from public.auto_link_view_events where owner_user_id=v_uid and created_at >= v_start and created_at < current_date + 1),
    'auto_link_views_prev_period', (select count(*) from public.auto_link_view_events where owner_user_id=v_uid and created_at >= v_prev_start and created_at < v_start),
    'auto_link_sales_period', (select count(*) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid' and coalesce(o.paid_at,o.created_at) >= v_start and coalesce(o.paid_at,o.created_at) < current_date + 1),
    'auto_link_sales_prev_period', (select count(*) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid' and coalesce(o.paid_at,o.created_at) >= v_prev_start and coalesce(o.paid_at,o.created_at) < v_start),
    'auto_link_revenue_period',
      (select coalesce(sum(creator_earning),0) from public.auto_link_view_events where owner_user_id=v_uid and created_at >= v_start and created_at < current_date + 1)
      + (select coalesce(sum(o.creator_net),0) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid' and coalesce(o.paid_at,o.created_at) >= v_start and coalesce(o.paid_at,o.created_at) < current_date + 1),
    'auto_link_revenue_prev_period',
      (select coalesce(sum(creator_earning),0) from public.auto_link_view_events where owner_user_id=v_uid and created_at >= v_prev_start and created_at < v_start)
      + (select coalesce(sum(o.creator_net),0) from public.auto_link_orders o join public.auto_links a on a.id=o.auto_link_id where a.user_id=v_uid and o.status='paid' and coalesce(o.paid_at,o.created_at) >= v_prev_start and coalesce(o.paid_at,o.created_at) < v_start),
    'payment_link_sales_period', (select count(*) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid' and coalesce(o.paid_at,o.created_at) >= v_start and coalesce(o.paid_at,o.created_at) < current_date + 1),
    'payment_link_sales_prev_period', (select count(*) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid' and coalesce(o.paid_at,o.created_at) >= v_prev_start and coalesce(o.paid_at,o.created_at) < v_start),
    'payment_link_revenue_period', (select coalesce(sum(o.creator_net),0) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid' and coalesce(o.paid_at,o.created_at) >= v_start and coalesce(o.paid_at,o.created_at) < current_date + 1),
    'payment_link_revenue_prev_period', (select coalesce(sum(o.creator_net),0) from public.payment_link_orders o join public.payment_links p on p.id=o.payment_link_id where p.user_id=v_uid and o.status='paid' and coalesce(o.paid_at,o.created_at) >= v_prev_start and coalesce(o.paid_at,o.created_at) < v_start),
    'auto_link_daily', v_auto_daily,
    'payment_link_daily', v_payment_daily
  ) into v_result;

  return v_result;
end;
$$;
revoke all on function public.get_dashboard_metrics(integer) from public, anon;
grant execute on function public.get_dashboard_metrics(integer) to authenticated;

-- ===== 15_public_home_stats.sql =====
-- BEARN MIGRATION 15: PUBLIC HOME PAGE AGGREGATE STATISTICS.
-- Exposes aggregate counts only; no user-identifying data is returned.
-- Apply after migrations 00..14.

create or replace function public.get_public_home_stats()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'total_users', (select count(*) from auth.users),
    'total_shared_links',
      (select count(*) from public.auto_links where is_published = true)
      + (select count(*) from public.payment_links where is_active = true),
    'total_paid_withdrawals',
      (select count(*) from public.withdraw_requests where status = 'paid')
  );
$$;

revoke all on function public.get_public_home_stats() from public, anon, authenticated;
grant execute on function public.get_public_home_stats() to anon, authenticated;

-- ===== 16_wallet_overview.sql =====
-- BEARN MIGRATION 16: WALLET OVERVIEW + FILTERED EARNING HISTORY.
-- Safe to re-run. Wallet reads are limited by RLS to auth.uid().

-- RLS policies alone are not enough: authenticated also needs SELECT privileges.
-- Keep these grants read-only; all wallet mutations remain server-side.
grant usage on schema public to authenticated;
grant select on table public.wallet_accounts, public.wallet_transactions to authenticated;

alter table public.wallet_accounts enable row level security;
alter table public.wallet_transactions enable row level security;

drop policy if exists "wallet read self" on public.wallet_accounts;
create policy "wallet read self" on public.wallet_accounts
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "transactions read self" on public.wallet_transactions;
create policy "transactions read self" on public.wallet_transactions
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.get_my_wallet_overview(
  p_start_date date,
  p_end_date date,
  p_limit integer default 5,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
  v_limit integer := least(greatest(coalesce(p_limit, 5), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_start date := coalesce(p_start_date, (now() at time zone 'Asia/Jakarta')::date);
  v_end date := coalesce(p_end_date, (now() at time zone 'Asia/Jakarta')::date);
begin
  if v_uid is null then
    raise exception using errcode = '28000', message = 'Sesi login tidak ditemukan. Silakan login kembali.';
  end if;

  if v_end < v_start then
    raise exception using errcode = '22007', message = 'Tanggal akhir tidak boleh lebih awal dari tanggal awal.';
  end if;

  if (v_end - v_start) > 366 then
    raise exception using errcode = '22023', message = 'Rentang tanggal maksimal 367 hari.';
  end if;

  select jsonb_build_object(
    'available_balance',
      coalesce((
        select wa.earning_balance
        from public.wallet_accounts wa
        where wa.user_id = v_uid
      ), 0),
    'topup_balance',
      coalesce((
        select wa.topup_balance
        from public.wallet_accounts wa
        where wa.user_id = v_uid
      ), 0),
    'auto_link_balance',
      coalesce((
        select sum(wt.amount)
        from public.wallet_transactions wt
        where wt.user_id = v_uid
          and wt.bucket = 'earning'
          and wt.direction = 'credit'
          and wt.reference_type in ('auto_link_view', 'auto_link_order')
      ), 0),
    'payment_link_balance',
      coalesce((
        select sum(wt.amount)
        from public.wallet_transactions wt
        where wt.user_id = v_uid
          and wt.bucket = 'earning'
          and wt.direction = 'credit'
          and wt.reference_type = 'payment_link_order'
      ), 0),
    'month_earnings',
      coalesce((
        select sum(wt.amount)
        from public.wallet_transactions wt
        where wt.user_id = v_uid
          and wt.bucket = 'earning'
          and wt.direction = 'credit'
          and wt.created_at >= (date_trunc('month', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta')
          and wt.created_at < ((date_trunc('month', now() at time zone 'Asia/Jakarta') + interval '1 month') at time zone 'Asia/Jakarta')
      ), 0),
    'range_earnings',
      coalesce((
        select sum(wt.amount)
        from public.wallet_transactions wt
        where wt.user_id = v_uid
          and wt.bucket = 'earning'
          and wt.direction = 'credit'
          and wt.created_at >= (v_start::timestamp at time zone 'Asia/Jakarta')
          and wt.created_at < ((v_end + 1)::timestamp at time zone 'Asia/Jakarta')
      ), 0),
    'range_start', v_start,
    'range_end', v_end,
    'total_count',
      (
        select count(*)
        from public.wallet_transactions wt
        where wt.user_id = v_uid
          and wt.bucket = 'earning'
          and wt.direction = 'credit'
          and wt.created_at >= (v_start::timestamp at time zone 'Asia/Jakarta')
          and wt.created_at < ((v_end + 1)::timestamp at time zone 'Asia/Jakarta')
      ),
    'items',
      coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', q.id,
            'amount', q.amount,
            'note', q.note,
            'reference_type', q.reference_type,
            'created_at', q.created_at,
            'category', case
              when q.reference_type in ('auto_link_view', 'auto_link_order') then 'Auto Link'
              when q.reference_type = 'payment_link_order' then 'Payment Link'
              else 'Pendapatan'
            end
          ) order by q.created_at desc, q.id desc
        )
        from (
          select wt.id, wt.amount, wt.note, wt.reference_type, wt.created_at
          from public.wallet_transactions wt
          where wt.user_id = v_uid
            and wt.bucket = 'earning'
            and wt.direction = 'credit'
            and wt.created_at >= (v_start::timestamp at time zone 'Asia/Jakarta')
            and wt.created_at < ((v_end + 1)::timestamp at time zone 'Asia/Jakarta')
          order by wt.created_at desc, wt.id desc
          limit v_limit offset v_offset
        ) q
      ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_my_wallet_overview(date, date, integer, integer) from public, anon;
grant execute on function public.get_my_wallet_overview(date, date, integer, integer) to authenticated;


-- ===== 17_withdrawal_system.sql =====
-- BEARN WITHDRAWAL SYSTEM (migration 17)
-- Extends the legacy withdraw_requests table created in migration 07.
-- All amounts are stored in IDR integer units. Jakarta business hours are enforced server-side.

create table if not exists public.payout_methods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  method_type text not null check (method_type in ('bank','ewallet')),
  provider text not null check (char_length(trim(provider)) between 2 and 60),
  account_name text not null check (char_length(trim(account_name)) between 2 and 100),
  account_number text not null check (char_length(trim(account_number)) between 3 and 64),
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payout_methods_user_idx on public.payout_methods(user_id, is_active, is_default desc);
alter table public.payout_methods enable row level security;
drop policy if exists "payout methods self read" on public.payout_methods;
drop policy if exists "payout methods self insert" on public.payout_methods;
drop policy if exists "payout methods self update" on public.payout_methods;
drop policy if exists "payout methods self delete" on public.payout_methods;
create policy "payout methods self read" on public.payout_methods for select to authenticated using (user_id = auth.uid());
create policy "payout methods self insert" on public.payout_methods for insert to authenticated with check (user_id = auth.uid());
create policy "payout methods self update" on public.payout_methods for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "payout methods self delete" on public.payout_methods for delete to authenticated using (user_id = auth.uid());
grant select, insert, update, delete on public.payout_methods to authenticated;

create or replace function public.keep_one_default_payout_method()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.is_default then
    update public.payout_methods
       set is_default = false, updated_at = now()
     where user_id = new.user_id and id <> new.id and is_default = true;
  end if;
  return new;
end;
$$;
drop trigger if exists payout_methods_one_default on public.payout_methods;
create trigger payout_methods_one_default
  after insert or update of is_default on public.payout_methods
  for each row execute function public.keep_one_default_payout_method();

create table if not exists public.withdrawal_settings (
  id boolean primary key default true check (id = true),
  instant_minimum bigint not null default 50000 check (instant_minimum >= 50000),
  instant_daily_limit bigint not null default 500000 check (instant_daily_limit >= 50000),
  instant_fee bigint not null default 13000 check (instant_fee >= 0),
  manual_minimum bigint not null default 100000 check (manual_minimum >= 100000),
  manual_daily_limit integer not null default 5 check (manual_daily_limit between 1 and 50),
  manual_fee bigint not null default 10000 check (manual_fee >= 0),
  tax_amount bigint not null default 0 check (tax_amount between 0 and 2500),
  opening_hour integer not null default 9 check (opening_hour between 0 and 23),
  closing_hour integer not null default 21 check (closing_hour between 1 and 24),
  timezone text not null default 'Asia/Jakarta',
  updated_at timestamptz not null default now()
);
insert into public.withdrawal_settings(id) values (true) on conflict (id) do nothing;
alter table public.withdrawal_settings enable row level security;
revoke all on public.withdrawal_settings from anon, authenticated;

create table if not exists public.withdrawal_holidays (
  holiday_date date primary key,
  name text not null,
  holiday_type text not null check (holiday_type in ('national','collective')),
  source_label text,
  source_url text,
  created_at timestamptz not null default now()
);
alter table public.withdrawal_holidays enable row level security;
drop policy if exists "withdrawal holidays authenticated read" on public.withdrawal_holidays;
drop policy if exists "withdrawal holidays admin manage" on public.withdrawal_holidays;
create policy "withdrawal holidays authenticated read" on public.withdrawal_holidays for select to authenticated using (true);
create policy "withdrawal holidays admin manage" on public.withdrawal_holidays for all to authenticated
  using (exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin'));
grant select on public.withdrawal_holidays to authenticated;
grant insert, update, delete on public.withdrawal_holidays to authenticated;

-- Official SKB 2026 dates (remaining 2026 closure dates) and 2027 national holidays + collective leave.
insert into public.withdrawal_holidays(holiday_date, name, holiday_type, source_label, source_url) values
  ('2026-12-24','Cuti Bersama Natal','collective','SKB 3 Menteri 2026','https://www.setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2026'),
  ('2026-12-25','Kelahiran Yesus Kristus (Natal)','national','SKB 3 Menteri 2026','https://www.setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2026'),
  ('2027-01-01','Tahun Baru 2027 Masehi','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-01-05','Isra Mikraj Nabi Muhammad SAW','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-02-05','Cuti Bersama Tahun Baru Imlek 2578 Kongzili','collective','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-02-06','Tahun Baru Imlek 2578 Kongzili','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-03-08','Hari Suci Nyepi (Tahun Baru Saka 1949)','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-03-09','Cuti Bersama Idulfitri 1448 H','collective','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-03-10','Idulfitri 1448 H','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-03-11','Idulfitri 1448 H','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-03-12','Cuti Bersama Idulfitri 1448 H','collective','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-03-15','Cuti Bersama Idulfitri 1448 H','collective','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-03-25','Cuti Bersama Wafat Yesus Kristus','collective','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-03-26','Wafat Yesus Kristus','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-03-28','Hari Kebangkitan Yesus Kristus (Paskah)','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-05-01','Hari Buruh Internasional','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-05-06','Kenaikan Yesus Kristus','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-05-17','Iduladha 1448 H','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-05-18','Cuti Bersama Iduladha 1448 H','collective','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-05-19','Cuti Bersama Waisak 2571 BE','collective','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-05-20','Hari Raya Waisak 2571 BE','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-06-01','Hari Lahir Pancasila','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-06-06','Tahun Baru Islam 1449 H','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-08-15','Maulid Nabi Muhammad SAW','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-08-17','Proklamasi Kemerdekaan RI','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-12-24','Cuti Bersama Natal','collective','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-12-25','Kelahiran Yesus Kristus (Natal)','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027'),
  ('2027-12-26','Isra Mikraj Nabi Muhammad SAW','national','SKB 3 Menteri 2027','https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027')
on conflict (holiday_date) do update set name = excluded.name, holiday_type = excluded.holiday_type,
  source_label = excluded.source_label, source_url = excluded.source_url;

-- Upgrade legacy request records without losing their IDs or status history.
alter table public.withdraw_requests
  add column if not exists withdraw_type text not null default 'manual',
  add column if not exists payout_method_id uuid references public.payout_methods(id) on delete set null,
  add column if not exists destination_type text not null default 'bank',
  add column if not exists destination_provider text,
  add column if not exists provider_fee bigint not null default 0,
  add column if not exists tax_amount bigint not null default 0,
  add column if not exists net_amount bigint not null default 0,
  add column if not exists terms_accepted boolean not null default false,
  add column if not exists processed_by uuid references auth.users(id) on delete set null,
  add column if not exists processed_at timestamptz,
  add column if not exists paid_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

update public.withdraw_requests
   set destination_provider = coalesce(destination_provider, destination_name),
       net_amount = case when net_amount = 0 then greatest(amount - provider_fee - tax_amount, 0) else net_amount end
 where destination_provider is null or net_amount = 0;

alter table public.withdraw_requests drop constraint if exists withdraw_requests_status_check;
alter table public.withdraw_requests add constraint withdraw_requests_status_check
  check (status in ('pending','processing','approved','returned','rejected','paid'));
alter table public.withdraw_requests drop constraint if exists withdraw_requests_withdraw_type_check;
alter table public.withdraw_requests add constraint withdraw_requests_withdraw_type_check
  check (withdraw_type in ('instant','manual'));
alter table public.withdraw_requests drop constraint if exists withdraw_requests_destination_type_check;
alter table public.withdraw_requests add constraint withdraw_requests_destination_type_check
  check (destination_type in ('bank','ewallet'));
alter table public.withdraw_requests drop constraint if exists withdraw_requests_amount_breakdown_check;
alter table public.withdraw_requests add constraint withdraw_requests_amount_breakdown_check
  check (provider_fee >= 0 and tax_amount between 0 and 2500 and net_amount >= 0 and net_amount <= amount);
create index if not exists withdraw_requests_user_created_idx on public.withdraw_requests(user_id, created_at desc);
create index if not exists withdraw_requests_admin_queue_idx on public.withdraw_requests(status, withdraw_type, created_at);

alter table public.withdraw_requests enable row level security;
drop policy if exists "withdraw self read" on public.withdraw_requests;
drop policy if exists "withdraw self insert" on public.withdraw_requests;
drop policy if exists "withdraw requests owner read" on public.withdraw_requests;
drop policy if exists "withdraw requests admin read" on public.withdraw_requests;
create policy "withdraw requests owner read" on public.withdraw_requests for select to authenticated
  using (user_id = auth.uid());
create policy "withdraw requests admin read" on public.withdraw_requests for select to authenticated
  using (exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin'));
revoke insert, update, delete on public.withdraw_requests from anon, authenticated;
grant select on public.withdraw_requests to authenticated;

create or replace function public.get_withdrawal_config()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_cfg public.withdrawal_settings%rowtype;
  v_local timestamp;
  v_date date;
  v_day integer;
  v_hour numeric;
  v_holiday_name text;
  v_reason text := null;
  v_kind text := null;
  v_is_open boolean := false;
  v_balance bigint := 0;
  v_instant_used bigint := 0;
  v_manual_count integer := 0;
  v_day_start timestamptz;
  v_day_end timestamptz;
begin
  if v_uid is null then raise exception 'Silakan login untuk melihat jadwal withdraw.'; end if;
  select * into v_cfg from public.withdrawal_settings where id = true;
  v_local := now() at time zone coalesce(v_cfg.timezone, 'Asia/Jakarta');
  v_date := v_local::date;
  v_day := extract(isodow from v_local)::integer;
  v_hour := extract(hour from v_local) + extract(minute from v_local) / 60.0;
  v_day_start := v_date::timestamp at time zone coalesce(v_cfg.timezone, 'Asia/Jakarta');
  v_day_end := (v_date + 1)::timestamp at time zone coalesce(v_cfg.timezone, 'Asia/Jakarta');
  select name into v_holiday_name from public.withdrawal_holidays where holiday_date = v_date;
  select earning_balance into v_balance from public.wallet_accounts where user_id = v_uid;
  select coalesce(sum(amount),0) into v_instant_used from public.withdraw_requests
   where user_id = v_uid and withdraw_type = 'instant' and created_at >= v_day_start and created_at < v_day_end
     and status not in ('returned','rejected');
  select count(*)::integer into v_manual_count from public.withdraw_requests
   where user_id = v_uid and withdraw_type = 'manual' and created_at >= v_day_start and created_at < v_day_end
     and status not in ('returned','rejected');
  if v_holiday_name is not null then
    v_reason := 'Layanan tutup karena ' || v_holiday_name || '.'; v_kind := 'holiday';
  elsif v_day in (6,7) then
    v_reason := 'Layanan withdraw tutup pada hari Sabtu dan Minggu. Silakan kembali pada hari kerja.'; v_kind := 'weekend';
  elsif v_hour < coalesce(v_cfg.opening_hour,9) or v_hour >= coalesce(v_cfg.closing_hour,21) then
    v_reason := 'Di luar jam layanan. Withdraw buka Senin–Jumat pukul 09.00–21.00 WIB.'; v_kind := 'hours';
  else
    v_is_open := true;
  end if;
  return jsonb_build_object(
    'is_open', v_is_open, 'closed_reason', v_reason, 'closed_kind', v_kind,
    'local_date', v_date, 'local_time', to_char(v_local, 'HH24:MI'),
    'opening_hour', coalesce(v_cfg.opening_hour,9), 'closing_hour', coalesce(v_cfg.closing_hour,21),
    'instant_minimum', coalesce(v_cfg.instant_minimum,50000), 'instant_daily_limit', coalesce(v_cfg.instant_daily_limit,500000),
    'instant_fee', coalesce(v_cfg.instant_fee,13000), 'manual_minimum', coalesce(v_cfg.manual_minimum,100000),
    'manual_daily_limit', coalesce(v_cfg.manual_daily_limit,5), 'manual_fee', coalesce(v_cfg.manual_fee,10000),
    'tax_amount', coalesce(v_cfg.tax_amount,0), 'available_balance', coalesce(v_balance,0),
    'instant_daily_used', coalesce(v_instant_used,0), 'manual_daily_used', coalesce(v_manual_count,0)
  );
end;
$$;

create or replace function public.get_my_withdraw_usage()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_cfg public.withdrawal_settings%rowtype; v_date date;
  v_start timestamptz; v_end timestamptz; v_instant bigint := 0; v_manual integer := 0;
begin
  if v_uid is null then raise exception 'Silakan login terlebih dahulu.'; end if;
  select * into v_cfg from public.withdrawal_settings where id = true;
  v_date := (now() at time zone coalesce(v_cfg.timezone,'Asia/Jakarta'))::date;
  v_start := v_date::timestamp at time zone coalesce(v_cfg.timezone,'Asia/Jakarta');
  v_end := (v_date + 1)::timestamp at time zone coalesce(v_cfg.timezone,'Asia/Jakarta');
  select coalesce(sum(amount),0) into v_instant from public.withdraw_requests where user_id=v_uid and withdraw_type='instant'
    and created_at >= v_start and created_at < v_end and status not in ('returned','rejected');
  select count(*)::integer into v_manual from public.withdraw_requests where user_id=v_uid and withdraw_type='manual'
    and created_at >= v_start and created_at < v_end and status not in ('returned','rejected');
  return jsonb_build_object('instant_amount',v_instant,'manual_count',v_manual);
end;
$$;

create or replace function public.submit_withdraw_request(
  p_withdraw_type text,
  p_amount bigint,
  p_payout_method_id uuid,
  p_terms_accepted boolean
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_cfg public.withdrawal_settings%rowtype; v_method public.payout_methods%rowtype;
  v_wallet public.wallet_accounts%rowtype; v_local timestamp; v_date date; v_day integer; v_hour numeric;
  v_holiday_name text; v_day_start timestamptz; v_day_end timestamptz;
  v_fee bigint; v_tax bigint; v_net bigint; v_instant_used bigint := 0; v_manual_count integer := 0;
  v_request public.withdraw_requests%rowtype;
begin
  if v_uid is null then raise exception 'Silakan login terlebih dahulu.'; end if;
  if p_terms_accepted is distinct from true then raise exception 'Persetujuan ketentuan withdraw wajib dicentang.'; end if;
  if p_withdraw_type not in ('instant','manual') then raise exception 'Jenis withdraw tidak valid.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Nominal withdraw tidak valid.'; end if;
  select * into v_cfg from public.withdrawal_settings where id = true for share;
  if not found then raise exception 'Pengaturan withdraw belum tersedia.'; end if;
  v_local := now() at time zone v_cfg.timezone; v_date := v_local::date;
  v_day := extract(isodow from v_local)::integer;
  v_hour := extract(hour from v_local) + extract(minute from v_local) / 60.0;
  select name into v_holiday_name from public.withdrawal_holidays where holiday_date = v_date;
  if v_holiday_name is not null then raise exception 'Withdraw tutup karena %.', v_holiday_name; end if;
  if v_day in (6,7) then raise exception 'Withdraw tutup pada hari Sabtu dan Minggu. Buka kembali Senin pukul 09.00 WIB.'; end if;
  if v_hour < v_cfg.opening_hour or v_hour >= v_cfg.closing_hour then raise exception 'Withdraw hanya buka Senin–Jumat pukul 09.00–21.00 WIB.'; end if;
  select * into v_method from public.payout_methods where id = p_payout_method_id and user_id = v_uid and is_active = true;
  if not found then raise exception 'Rekening tujuan tidak ditemukan. Silakan simpan rekening di Pengaturan.'; end if;
  if p_withdraw_type = 'instant' then
    if p_amount < v_cfg.instant_minimum then raise exception 'Minimal withdraw instan Rp%.', v_cfg.instant_minimum; end if;
    v_fee := v_cfg.instant_fee;
  else
    if p_amount < v_cfg.manual_minimum then raise exception 'Minimal withdraw manual Rp%.', v_cfg.manual_minimum; end if;
    v_fee := v_cfg.manual_fee;
  end if;
  v_tax := v_cfg.tax_amount;
  v_net := p_amount - v_fee - v_tax;
  if v_net <= 0 then raise exception 'Nominal bersih setelah biaya dan pajak harus lebih dari Rp0.'; end if;
  v_day_start := v_date::timestamp at time zone v_cfg.timezone;
  v_day_end := (v_date + 1)::timestamp at time zone v_cfg.timezone;

  insert into public.wallet_accounts(user_id) values(v_uid) on conflict(user_id) do nothing;
  select * into v_wallet from public.wallet_accounts where user_id = v_uid for update;
  if v_wallet.earning_balance < p_amount then raise exception 'Saldo penghasilan tidak mencukupi. Saldo tersedia Rp%.', v_wallet.earning_balance; end if;

  if p_withdraw_type = 'instant' then
    select coalesce(sum(amount),0) into v_instant_used from public.withdraw_requests where user_id=v_uid and withdraw_type='instant'
      and created_at >= v_day_start and created_at < v_day_end and status not in ('returned','rejected');
    if v_instant_used + p_amount > v_cfg.instant_daily_limit then
      raise exception 'Batas withdraw instan harian Rp% sudah terlampaui. Sisa limit hari ini Rp%.', v_cfg.instant_daily_limit, greatest(v_cfg.instant_daily_limit-v_instant_used,0);
    end if;
  else
    select count(*)::integer into v_manual_count from public.withdraw_requests where user_id=v_uid and withdraw_type='manual'
      and created_at >= v_day_start and created_at < v_day_end and status not in ('returned','rejected');
    if v_manual_count >= v_cfg.manual_daily_limit then raise exception 'Batas withdraw manual maksimal % kali per hari sudah tercapai.', v_cfg.manual_daily_limit; end if;
  end if;

  insert into public.withdraw_requests(
    user_id, amount, destination_name, destination_account, status, withdraw_type, payout_method_id,
    destination_type, destination_provider, provider_fee, tax_amount, net_amount, terms_accepted
  ) values (
    v_uid, p_amount, v_method.account_name, v_method.account_number, 'pending', p_withdraw_type, v_method.id,
    v_method.method_type, v_method.provider, v_fee, v_tax, v_net, true
  ) returning * into v_request;

  update public.wallet_accounts set earning_balance = earning_balance - p_amount, updated_at = now() where user_id = v_uid;
  insert into public.wallet_transactions(user_id,bucket,direction,amount,reference_type,reference_id,note)
  values(v_uid,'earning','debit',p_amount,'withdraw_request',v_request.id,
    case when p_withdraw_type='instant' then 'Pengajuan withdraw instan (prioritas)' else 'Pengajuan withdraw manual' end);

  insert into public.notifications(user_id,title,body)
  values(v_uid,
    'Pengajuan withdraw diterima',
    format('Pengajuan withdraw %s sebesar Rp%s sudah diterima dan menunggu pemeriksaan admin. Tujuan: %s · %s · %s. ID: %s.',
      case when p_withdraw_type='instant' then 'instan' else 'manual' end,
      to_char(p_amount,'FM999G999G999G999'), v_method.provider, v_method.account_name,
      v_method.account_number, v_request.id));

  return jsonb_build_object('id',v_request.id,'amount',v_request.amount,'provider_fee',v_request.provider_fee,
    'tax_amount',v_request.tax_amount,'net_amount',v_request.net_amount,'status',v_request.status,
    'withdraw_type',v_request.withdraw_type,'created_at',v_request.created_at);
end;
$$;

create or replace function public.admin_get_withdraw_requests(
  p_status text default null,
  p_limit integer default 100
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_admin uuid := auth.uid();
  v_role text;
  v_rows jsonb;
begin
  if v_admin is null then raise exception 'Login admin diperlukan.'; end if;
  select role into v_role from public.profiles where user_id = v_admin;
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin yang dapat melihat pengajuan withdraw.'; end if;
  if p_status is not null and p_status not in ('pending','processing','approved','paid','returned','rejected') then
    raise exception 'Filter status withdraw tidak valid.';
  end if;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc), '[]'::jsonb)
    into v_rows
  from (
    select w.id, w.user_id, coalesce(nullif(trim(p.full_name),''), p.username, 'Member') as member_name,
      p.username, w.withdraw_type, w.amount, w.provider_fee, w.tax_amount, w.net_amount,
      w.destination_type, w.destination_provider, w.destination_name, w.destination_account,
      w.status, w.admin_note, w.created_at, w.updated_at, w.processed_at, w.paid_at
    from public.withdraw_requests w
    left join public.profiles p on p.user_id = w.user_id
    where p_status is null or w.status = p_status
    order by w.created_at desc
    limit least(greatest(coalesce(p_limit,100),1),250)
  ) q;
  return v_rows;
end;
$$;

create or replace function public.admin_update_withdraw_status(
  p_request_id uuid,
  p_status text,
  p_admin_note text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_admin uuid := auth.uid();
  v_role text;
  v_request public.withdraw_requests%rowtype;
  v_title text;
  v_body text;
  v_note text := nullif(trim(p_admin_note),'');
  v_destination text;
begin
  if v_admin is null then raise exception 'Login admin diperlukan.'; end if;
  select role into v_role from public.profiles where user_id = v_admin;
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin yang dapat memproses withdraw.'; end if;
  if p_status is null or p_status not in ('processing','paid','rejected') then raise exception 'Status withdraw tidak valid.'; end if;
  if p_status = 'rejected' and v_note is null then raise exception 'Alasan penolakan wajib diisi.'; end if;

  select * into v_request from public.withdraw_requests where id = p_request_id for update;
  if not found then raise exception 'Pengajuan withdraw tidak ditemukan.'; end if;
  if v_request.status in ('paid','returned','rejected') then raise exception 'Pengajuan ini sudah selesai diproses.'; end if;
  if p_status = 'processing' and v_request.status <> 'pending' then
    raise exception 'Pengajuan ini hanya dapat ditandai diproses satu kali dari status menunggu.';
  end if;
  if v_note is null then v_note := nullif(trim(v_request.admin_note),''); end if;

  if p_status = 'rejected' then
    insert into public.wallet_accounts(user_id) values(v_request.user_id) on conflict(user_id) do nothing;
    update public.wallet_accounts set earning_balance = earning_balance + v_request.amount, updated_at = now()
      where user_id = v_request.user_id;
    insert into public.wallet_transactions(user_id,bucket,direction,amount,reference_type,reference_id,note)
    values(v_request.user_id,'earning','credit',v_request.amount,'withdraw_refund',v_request.id,v_note);
  end if;

  update public.withdraw_requests set status=p_status, admin_note=v_note,
    processed_by=v_admin, processed_at=now(),
    paid_at=case when p_status='paid' then now() else paid_at end,
    updated_at=now()
  where id=p_request_id returning * into v_request;

  v_destination := format('%s · %s · %s', coalesce(v_request.destination_provider,'—'),
    coalesce(v_request.destination_name,'—'), coalesce(v_request.destination_account,'—'));
  if p_status = 'processing' then
    v_title := 'Withdraw sedang diproses';
    v_body := format('Pengajuan withdraw %s sebesar Rp%s sedang diproses admin. Tujuan: %s. Dana bersih: Rp%s.%s ID: %s.',
      case when v_request.withdraw_type='instant' then 'instan' else 'manual' end,
      to_char(v_request.amount,'FM999G999G999G999'), v_destination,
      to_char(v_request.net_amount,'FM999G999G999G999'),
      case when v_note is not null then ' Catatan admin: '||v_note||'.' else '' end, v_request.id);
  elsif p_status = 'paid' then
    v_title := 'Withdraw sudah dibayar';
    v_body := format('Withdraw %s sebesar Rp%s sudah berhasil dibayar. Atas nama %s, tujuan %s. Dana bersih yang dibayarkan: Rp%s.%s ID: %s.',
      case when v_request.withdraw_type='instant' then 'instan' else 'manual' end,
      to_char(v_request.amount,'FM999G999G999G999'), coalesce(v_request.destination_name,'—'),
      v_destination, to_char(v_request.net_amount,'FM999G999G999G999'),
      case when v_note is not null then ' Catatan admin: '||v_note||'.' else '' end, v_request.id);
  else
    v_title := 'Withdraw ditolak';
    v_body := format('Pengajuan withdraw %s sebesar Rp%s ditolak dan saldo Rp%s dikembalikan ke saldo penghasilan. Atas nama %s, tujuan %s. Alasan penolakan: %s. ID: %s.',
      case when v_request.withdraw_type='instant' then 'instan' else 'manual' end,
      to_char(v_request.amount,'FM999G999G999G999'), to_char(v_request.amount,'FM999G999G999G999'),
      coalesce(v_request.destination_name,'—'), v_destination, v_note, v_request.id);
  end if;

  insert into public.notifications(user_id,title,body)
  values(v_request.user_id,v_title,v_body);

  return jsonb_build_object('id',v_request.id,'status',v_request.status,'admin_note',v_request.admin_note,
    'processed_at',v_request.processed_at,'paid_at',v_request.paid_at);
end;
$$;

create or replace function public.admin_set_withdraw_tax(p_tax_amount bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_admin uuid := auth.uid(); v_role text;
begin
  if v_admin is null then raise exception 'Login admin diperlukan.'; end if;
  select role into v_role from public.profiles where user_id=v_admin;
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak.'; end if;
  if p_tax_amount is null or p_tax_amount < 0 or p_tax_amount > 2500 then raise exception 'Pajak harus antara Rp0 sampai Rp2.500.'; end if;
  update public.withdrawal_settings set tax_amount=p_tax_amount, updated_at=now() where id=true;
  return jsonb_build_object('tax_amount',p_tax_amount);
end;
$$;

revoke all on function public.get_withdrawal_config() from public;
revoke all on function public.get_my_withdraw_usage() from public;
revoke all on function public.submit_withdraw_request(text,bigint,uuid,boolean) from public;
revoke all on function public.admin_update_withdraw_status(uuid,text,text) from public;
revoke all on function public.admin_get_withdraw_requests(text,integer) from public;
revoke all on function public.admin_set_withdraw_tax(bigint) from public;
grant execute on function public.get_withdrawal_config() to authenticated;
grant execute on function public.get_my_withdraw_usage() to authenticated;
grant execute on function public.submit_withdraw_request(text,bigint,uuid,boolean) to authenticated;
grant execute on function public.admin_update_withdraw_status(uuid,text,text) to authenticated;
grant execute on function public.admin_get_withdraw_requests(text,integer) to authenticated;
grant execute on function public.admin_set_withdraw_tax(bigint) to authenticated;

-- ===== 18_go_endorse_slots.sql =====
-- BEARN GO: managed endorse creatives for the three public Go page placements.
-- Admin panel can manage rows directly through Supabase using the authenticated admin role.

create table if not exists public.go_endorse_slots (
  id uuid primary key default gen_random_uuid(),
  slot_key text not null unique check (slot_key in ('top','middle','bottom')),
  title text,
  image_url text not null check (image_url ~* '^https://'),
  target_url text not null check (target_url ~* '^https?://'),
  alt_text text,
  is_active boolean not null default false,
  sort_order integer not null default 0,
  starts_at timestamptz,
  ends_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint go_endorse_valid_schedule check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create index if not exists go_endorse_slots_active_order_idx
  on public.go_endorse_slots (is_active, sort_order, slot_key);

alter table public.go_endorse_slots enable row level security;

drop policy if exists "go endorse public active read" on public.go_endorse_slots;
create policy "go endorse public active read"
  on public.go_endorse_slots for select to anon, authenticated
  using (
    is_active = true
    and (starts_at is null or starts_at <= now())
    and (ends_at is null or ends_at > now())
  );

drop policy if exists "go endorse admin read all" on public.go_endorse_slots;
create policy "go endorse admin read all"
  on public.go_endorse_slots for select to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid() and p.role = 'admin'
    )
  );

drop policy if exists "go endorse admin insert" on public.go_endorse_slots;
create policy "go endorse admin insert"
  on public.go_endorse_slots for insert to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid() and p.role = 'admin'
    )
  );

drop policy if exists "go endorse admin update" on public.go_endorse_slots;
create policy "go endorse admin update"
  on public.go_endorse_slots for update to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid() and p.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid() and p.role = 'admin'
    )
  );

drop policy if exists "go endorse admin delete" on public.go_endorse_slots;
create policy "go endorse admin delete"
  on public.go_endorse_slots for delete to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid() and p.role = 'admin'
    )
  );

grant select on public.go_endorse_slots to anon, authenticated;
grant insert, update, delete on public.go_endorse_slots to authenticated;

-- ===== 23_assign_initial_admin.sql =====
-- BEARN MIGRATION 23: ASSIGN THE REQUESTED INITIAL ADMIN ACCOUNT.
-- Run after the account has registered and verified its email in Supabase Auth.
-- If the email is not present in auth.users, this script intentionally stops.
do $$
declare
  v_user_id uuid;
begin
  select id into v_user_id
  from auth.users
  where lower(email) = lower('videyindo6@gmail.com')
  limit 1;

  if v_user_id is null then
    raise exception 'Akun videyindo6@gmail.com belum terdaftar di Supabase Auth. Daftarkan akun tersebut terlebih dahulu, lalu jalankan ulang SQL ini.';
  end if;

  update public.profiles
  set role = 'admin', updated_at = now()
  where user_id = v_user_id;

  if not found then
    insert into public.profiles(user_id, role)
    values (v_user_id, 'admin');
  end if;
end;
$$;

-- ===== 24_profile_devices.sql =====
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

-- ===== 28_profiles_read_permission_fix.sql =====
-- BEARN MIGRATION 28: FIX PROFILES READ PERMISSION
-- The frontend reads only the signed-in user's own profile (role/username/name).
-- RLS policy "profiles read self" remains in force, so this does NOT expose
-- other members' profiles and does not grant anonymous access.

grant select on table public.profiles to authenticated;


-- ===== 29_fix_payment_link_admin_ambiguous_user_id.sql =====
-- Fix: column reference "user_id" is ambiguous in admin_get_payment_link_access_requests.
-- The function RETURNS TABLE includes an output variable named user_id.
-- Always qualify profiles columns to avoid PL/pgSQL name collisions.

create or replace function public.admin_get_payment_link_access_requests(
  p_status text default 'all',
  p_limit integer default 250
)
returns table(
  id uuid,
  user_id uuid,
  username text,
  email text,
  full_name text,
  reason text,
  status text,
  admin_note text,
  created_at timestamptz,
  vip_active boolean,
  has_paid_withdraw boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  select p.role
    into v_role
  from public.profiles as p
  where p.user_id = auth.uid();

  if v_role is distinct from 'admin' then
    raise exception 'Akses ditolak. Hanya admin yang dapat melihat pengajuan Payment Link.';
  end if;

  if p_status not in ('all', 'pending', 'approved', 'rejected') then
    raise exception 'Filter status tidak valid.';
  end if;

  return query
  select
    r.id,
    r.user_id,
    r.username,
    r.email,
    r.full_name,
    r.reason,
    r.status,
    r.admin_note,
    r.created_at,
    exists (
      select 1
      from public.vip_memberships as v
      where v.user_id = r.user_id
        and v.status = 'active'
        and (v.starts_at is null or v.starts_at <= now())
        and (v.expires_at is null or v.expires_at > now())
    ) as vip_active,
    exists (
      select 1
      from public.withdraw_requests as w
      where w.user_id = r.user_id
        and w.status = 'paid'
    ) as has_paid_withdraw
  from public.payment_link_access_requests as r
  where p_status = 'all' or r.status = p_status
  order by r.created_at desc
  limit greatest(1, least(coalesce(p_limit, 250), 500));
end;
$$;

revoke all on function public.admin_get_payment_link_access_requests(text, integer) from public, anon;
grant execute on function public.admin_get_payment_link_access_requests(text, integer) to authenticated;


-- ===== 31_payment_link_access_rules.sql =====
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


-- ===== 32_fix_payment_links_table_permission.sql =====
-- BEARN MIGRATION 32: FIX PAYMENT LINK TABLE PRIVILEGES
-- RLS policies control WHICH rows a member may insert.
-- PostgreSQL table grants control WHETHER the role may access the table at all.
-- The create-payment-link page inserts directly into public.payment_links as
-- the authenticated Supabase user, so authenticated needs INSERT privilege.

grant usage on schema public to authenticated;
grant insert on table public.payment_links to authenticated;

-- Keep row-level security enabled. This policy permits only:
-- 1) the signed-in user inserting a row for their own user_id; and
-- 2) users whose access is automatic (active VIP OR >=1 paid withdrawal),
--    or who have an admin-approved Payment Link access request.
alter table public.payment_links enable row level security;

drop policy if exists "payment links owner insert" on public.payment_links;
drop policy if exists "payment links approved creator insert" on public.payment_links;
drop policy if exists "payment links eligible or approved creator insert" on public.payment_links;

create policy "payment links eligible or approved creator insert"
on public.payment_links
for insert
to authenticated
with check (
  user_id = auth.uid()
  and public.bearn_can_create_payment_link()
);

-- Do not grant INSERT to anon. Existing SELECT/UPDATE policies remain unchanged.
revoke insert on table public.payment_links from anon;


-- ===== 33_payment_link_cashi_checkout.sql =====
-- BEARN MIGRATION 33: Complete Cashi checkout for creator-priced Payment Links.
-- Apply after migrations 03, 08, 19 and 20.
alter table public.payment_links
  add column if not exists destination_url text;

alter table public.payment_link_orders
  add column if not exists checkout_reference text unique,
  add column if not exists provider_payload jsonb;

-- The server creates orders using the service role only. Keep public clients
-- from forging paid orders or wallet credits.
alter table public.payment_link_orders enable row level security;
revoke insert, update, delete on public.payment_link_orders from anon, authenticated;
grant select, insert, update on public.payment_link_orders to service_role;

drop policy if exists "payment orders buyer read" on public.payment_link_orders;
create policy "payment orders buyer read"
  on public.payment_link_orders for select to authenticated
  using (buyer_user_id = auth.uid());
drop policy if exists "payment orders seller read" on public.payment_link_orders;
create policy "payment orders seller read"
  on public.payment_link_orders for select to authenticated
  using (exists (
    select 1 from public.payment_links p
    where p.id = payment_link_orders.payment_link_id and p.user_id = auth.uid()
  ));

create index if not exists payment_link_orders_provider_reference_idx
  on public.payment_link_orders(provider_reference) where provider_reference is not null;

-- Derive the billed amount and revenue split from the published link record.
-- The browser/server request cannot choose a different amount or fee split.
create or replace function public.set_bearn_payment_link_order_amounts()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_price bigint;
begin
  select price into v_price
  from public.payment_links
  where id = new.payment_link_id and is_active = true;
  if v_price is null then
    raise exception 'Payment Link tidak ditemukan atau sudah tidak aktif.';
  end if;
  new.gross_amount := v_price;
  new.platform_fee := public.payment_link_fee_for_price(v_price);
  new.creator_net := v_price - new.platform_fee;
  if new.provider is null then new.provider := 'CASHI'; end if;
  return new;
end;
$$;

drop trigger if exists set_bearn_payment_link_order_amounts_before_insert
  on public.payment_link_orders;
create trigger set_bearn_payment_link_order_amounts_before_insert
before insert on public.payment_link_orders
for each row execute function public.set_bearn_payment_link_order_amounts();
create index if not exists payment_link_orders_checkout_reference_idx
  on public.payment_link_orders(checkout_reference) where checkout_reference is not null;

notify pgrst, 'reload schema';
