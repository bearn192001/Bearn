-- BEARN MIGRATION 36: PUBLIC HOME WITHDRAWAL AMOUNT
-- Reports the actual sum of successfully paid withdrawal requests.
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
      (select count(*) from public.withdraw_requests where status = 'paid'),
    'total_paid_withdrawal_amount',
      (select coalesce(sum(amount), 0) from public.withdraw_requests where status = 'paid')
  );
$$;

revoke all on function public.get_public_home_stats() from public;
grant execute on function public.get_public_home_stats() to anon, authenticated;
