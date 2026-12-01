-- BEARN AUTH: persist signup username in profiles. Safe to re-run.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_username text; v_full_name text;
begin
  v_username := nullif(lower(trim(coalesce(new.raw_user_meta_data->>'username', ''))), '');
  v_full_name := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), v_username, '');
  insert into public.profiles (user_id, full_name, username)
  values (new.id, v_full_name, v_username)
  on conflict (user_id) do update
    set full_name = excluded.full_name,
        username = coalesce(excluded.username, public.profiles.username),
        updated_at = now();
  insert into public.wallet_accounts (user_id) values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created_bearn on auth.users;
create trigger on_auth_user_created_bearn after insert on auth.users
for each row execute function public.handle_new_user();
