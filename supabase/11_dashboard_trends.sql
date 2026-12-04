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
      'revenue', coalesce(s.earnings, 0),
      'platform_fee', coalesce(s.platform_fee, 0)
    ) order by d.day), '[]'::jsonb)
    into v_payment_daily
  from generate_series(v_start, current_date, interval '1 day') as d(day)
  left join lateral (
    select count(*)::bigint as sales, coalesce(sum(o.creator_net), 0)::bigint as earnings,
      coalesce(sum(o.platform_fee), 0)::bigint as platform_fee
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
