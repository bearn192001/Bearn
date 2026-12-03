-- BEARN MIGRATION 28: FIX PROFILES READ PERMISSION
-- The frontend reads only the signed-in user's own profile (role/username/name).
-- RLS policy "profiles read self" remains in force, so this does NOT expose
-- other members' profiles and does not grant anonymous access.

grant select on table public.profiles to authenticated;
