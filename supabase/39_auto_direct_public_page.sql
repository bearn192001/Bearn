-- BEARN MIGRATION 39: AUTO DIRECT PUBLIC PAGE, VIEWS, LIKES AND SOCIAL LINKS
-- Run this file in Supabase SQL Editor before deploying the matching website files.

begin;

create table if not exists public.bearn_auto_link_public_settings (
  id smallint primary key default 1 check (id = 1),
  ticker_text text not null default 'Gabung bersama BEARN dan mulai buat link kamu sendiri!',
  register_url text not null default '/register.html',
  social_links jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  constraint bearn_auto_link_social_links_array check (jsonb_typeof(social_links) = 'array')
);
insert into public.bearn_auto_link_public_settings(id) values (1) on conflict (id) do nothing;

create table if not exists public.auto_link_public_views (
  id bigserial primary key,
  auto_link_id uuid not null references public.auto_links(id) on delete cascade,
  visitor_key uuid not null,
  view_date date not null default current_date,
  created_at timestamptz not null default now(),
  unique (auto_link_id, visitor_key, view_date)
);
create index if not exists auto_link_public_views_link_idx on public.auto_link_public_views(auto_link_id);

create table if not exists public.auto_link_public_likes (
  auto_link_id uuid not null references public.auto_links(id) on delete cascade,
  visitor_key uuid not null,
  created_at timestamptz not null default now(),
  primary key (auto_link_id, visitor_key)
);

alter table public.bearn_auto_link_public_settings enable row level security;
alter table public.auto_link_public_views enable row level security;
alter table public.auto_link_public_likes enable row level security;
revoke all on public.bearn_auto_link_public_settings from anon, authenticated;
revoke all on public.auto_link_public_views from anon, authenticated;
revoke all on public.auto_link_public_likes from anon, authenticated;
grant all on public.bearn_auto_link_public_settings to service_role;
grant all on public.auto_link_public_views to service_role;
grant all on public.auto_link_public_likes to service_role;
grant usage, select on sequence public.auto_link_public_views_id_seq to service_role;

create or replace function public.bearn_public_auto_link_settings()
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'ticker_text', ticker_text,
    'register_url', register_url,
    'social_links', social_links
  ) from public.bearn_auto_link_public_settings where id=1;
$$;
revoke all on function public.bearn_public_auto_link_settings() from public;
grant execute on function public.bearn_public_auto_link_settings() to anon, authenticated, service_role;

create or replace function public.bearn_public_auto_link_stats(p_slug text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_link public.auto_links%rowtype; v_views bigint; v_likes bigint;
begin
  select * into v_link from public.auto_links where slug=p_slug and is_published=true
    and coalesce(moderation_status,'active')='active' and access_mode='instant' limit 1;
  if not found then raise exception 'Auto Link tidak tersedia.'; end if;
  select coalesce(v_link.click_count,0) + count(*) into v_views from public.auto_link_public_views where auto_link_id=v_link.id;
  select count(*) into v_likes from public.auto_link_public_likes where auto_link_id=v_link.id;
  return jsonb_build_object('view_count',coalesce(v_views,0),'like_count',coalesce(v_likes,0));
end;
$$;
revoke all on function public.bearn_public_auto_link_stats(text) from public;
grant execute on function public.bearn_public_auto_link_stats(text) to anon, authenticated, service_role;

create or replace function public.bearn_public_auto_link_view(p_slug text,p_visitor_key uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_link public.auto_links%rowtype; v_views bigint; v_likes bigint; v_liked boolean;
begin
  if p_visitor_key is null then raise exception 'Identitas pengunjung tidak valid.'; end if;
  select * into v_link from public.auto_links where slug=p_slug and is_published=true
    and coalesce(moderation_status,'active')='active' and access_mode='instant' limit 1;
  if not found then raise exception 'Auto Link tidak tersedia.'; end if;
  insert into public.auto_link_public_views(auto_link_id,visitor_key,view_date)
    values(v_link.id,p_visitor_key,current_date) on conflict(auto_link_id,visitor_key,view_date) do nothing;
  select coalesce(v_link.click_count,0) + count(*) into v_views from public.auto_link_public_views where auto_link_id=v_link.id;
  select count(*) into v_likes from public.auto_link_public_likes where auto_link_id=v_link.id;
  select exists(select 1 from public.auto_link_public_likes where auto_link_id=v_link.id and visitor_key=p_visitor_key) into v_liked;
  return jsonb_build_object('view_count',coalesce(v_views,0),'like_count',coalesce(v_likes,0),'liked',v_liked);
end;
$$;
revoke all on function public.bearn_public_auto_link_view(text,uuid) from public;
grant execute on function public.bearn_public_auto_link_view(text,uuid) to anon, authenticated, service_role;

create or replace function public.bearn_public_auto_link_like(p_slug text,p_visitor_key uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_link public.auto_links%rowtype; v_likes bigint; v_liked boolean;
begin
  if p_visitor_key is null then raise exception 'Identitas pengunjung tidak valid.'; end if;
  select * into v_link from public.auto_links where slug=p_slug and is_published=true
    and coalesce(moderation_status,'active')='active' and access_mode='instant' limit 1;
  if not found then raise exception 'Auto Link tidak tersedia.'; end if;
  if exists(select 1 from public.auto_link_public_likes where auto_link_id=v_link.id and visitor_key=p_visitor_key) then
    delete from public.auto_link_public_likes where auto_link_id=v_link.id and visitor_key=p_visitor_key;
    v_liked:=false;
  else
    insert into public.auto_link_public_likes(auto_link_id,visitor_key) values(v_link.id,p_visitor_key)
      on conflict(auto_link_id,visitor_key) do nothing;
    v_liked:=true;
  end if;
  select count(*) into v_likes from public.auto_link_public_likes where auto_link_id=v_link.id;
  return jsonb_build_object('liked',v_liked,'like_count',coalesce(v_likes,0));
end;
$$;
revoke all on function public.bearn_public_auto_link_like(text,uuid) from public;
grant execute on function public.bearn_public_auto_link_like(text,uuid) to anon, authenticated, service_role;

create or replace function public.bearn_admin_get_auto_link_public_settings()
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_role text;
begin
  select role into v_role from public.profiles where user_id=auth.uid();
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin.'; end if;
  return (select to_jsonb(s) from public.bearn_auto_link_public_settings s where id=1);
end;
$$;
revoke all on function public.bearn_admin_get_auto_link_public_settings() from public,anon;
grant execute on function public.bearn_admin_get_auto_link_public_settings() to authenticated;

create or replace function public.bearn_admin_save_auto_link_public_settings(
  p_ticker_text text,
  p_register_url text,
  p_social_links jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_role text; v_item jsonb; v_platform text; v_url text;
begin
  select role into v_role from public.profiles where user_id=auth.uid();
  if v_role is distinct from 'admin' then raise exception 'Akses ditolak. Hanya admin.'; end if;
  if nullif(trim(coalesce(p_ticker_text,'')),'') is null or length(p_ticker_text)>240 then
    raise exception 'Teks berjalan wajib diisi dan maksimal 240 karakter.';
  end if;
  if not (coalesce(p_register_url,'') ~* '^https?://' or (coalesce(p_register_url,'') ~ '^/' and coalesce(p_register_url,'') !~ '^//')) then raise exception 'URL daftar harus berupa URL http(s) atau path internal.'; end if;
  if jsonb_typeof(coalesce(p_social_links,'[]'::jsonb)) <> 'array' then raise exception 'Daftar sosial media tidak valid.'; end if;
  if jsonb_array_length(coalesce(p_social_links,'[]'::jsonb)) > 20 then raise exception 'Maksimal 20 tautan sosial media.'; end if;
  for v_item in select value from jsonb_array_elements(coalesce(p_social_links,'[]'::jsonb)) loop
    v_platform:=v_item->>'platform'; v_url:=v_item->>'url';
    if coalesce(v_platform,'') not in ('telegram','whatsapp','facebook','youtube','x') then raise exception 'Platform sosial media tidak didukung.'; end if;
    if coalesce(v_url,'') !~* '^https?://' then raise exception 'Setiap URL sosial media harus diawali http:// atau https://.'; end if;
    if length(coalesce(v_item->>'label',''))>60 then raise exception 'Nama tautan maksimal 60 karakter.'; end if;
  end loop;
  insert into public.bearn_auto_link_public_settings(id,ticker_text,register_url,social_links,updated_at)
    values(1,trim(p_ticker_text),trim(p_register_url),coalesce(p_social_links,'[]'::jsonb),now())
  on conflict(id) do update set ticker_text=excluded.ticker_text,register_url=excluded.register_url,
    social_links=excluded.social_links,updated_at=now();
  return jsonb_build_object('success',true);
end;
$$;
revoke all on function public.bearn_admin_save_auto_link_public_settings(text,text,jsonb) from public,anon;
grant execute on function public.bearn_admin_save_auto_link_public_settings(text,text,jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
