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
