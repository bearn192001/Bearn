-- BEARN MIGRATION 26: Editable Tag 2 task links.
-- Run this migration in the Supabase SQL Editor before using Tag 2 admin settings.
create table if not exists public.auto_link_tag2_settings (
  id integer primary key default 1 check (id = 1),
  ad_url text not null default '',
  whatsapp_url text not null default '',
  extra_tasks jsonb not null default '[]'::jsonb check (jsonb_typeof(extra_tasks) = 'array'),
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.auto_link_tag2_settings (id) values (1) on conflict (id) do nothing;
alter table public.auto_link_tag2_settings enable row level security;
revoke all on public.auto_link_tag2_settings from anon, authenticated;
grant select on public.auto_link_tag2_settings to anon, authenticated;
grant insert, update on public.auto_link_tag2_settings to authenticated;
drop policy if exists "tag2 settings public read" on public.auto_link_tag2_settings;
create policy "tag2 settings public read" on public.auto_link_tag2_settings
 for select to anon, authenticated using (true);
drop policy if exists "tag2 settings admin manage" on public.auto_link_tag2_settings;
create policy "tag2 settings admin manage" on public.auto_link_tag2_settings
 for all to authenticated
 using (exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin'))
 with check (exists (select 1 from public.profiles p where p.user_id = auth.uid() and p.role = 'admin'));
