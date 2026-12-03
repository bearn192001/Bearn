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
