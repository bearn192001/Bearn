-- Public-safe total sales counter for Payment Link landing pages.
-- Returns only the count of paid orders for one active slug.
create or replace function public.get_public_payment_link_sales(p_slug text)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::bigint
  from public.payment_link_orders o
  join public.payment_links p on p.id = o.payment_link_id
  where p.slug = p_slug
    and p.is_active = true
    and o.status = 'paid';
$$;

revoke all on function public.get_public_payment_link_sales(text) from public;
grant execute on function public.get_public_payment_link_sales(text) to anon, authenticated;
