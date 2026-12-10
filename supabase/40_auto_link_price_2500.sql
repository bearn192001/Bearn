-- BEARN migration 40: AutoLink direct access price update.
-- New purchases: buyer base price Rp2,500; creator Rp2,000; BEARN Rp500.
-- Cashi admin fee is charged separately by the gateway and is not part of this split.
-- Existing historical orders retain their original gross_amount and revenue split.

-- Migration 08 created a fixed gross_amount=3500 check. Remove only checks
-- that hard-code the former AutoLink amount; preserve all other constraints.
do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select conname
    from pg_constraint
    where conrelid = 'public.auto_link_orders'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%gross_amount%3500%'
  loop
    execute format('alter table public.auto_link_orders drop constraint %I', v_constraint.conname);
  end loop;
end $$;

alter table public.auto_link_orders
  alter column gross_amount set default 2500,
  alter column creator_net set default 2000,
  alter column platform_fee set default 500;

-- Store the actual amount charged to the buyer separately from the revenue split.
-- Historical rows keep their original total; new AutoLink orders add Cashi admin fee.
alter table public.auto_link_orders
  add column if not exists buyer_total_amount bigint;
update public.auto_link_orders
  set buyer_total_amount = gross_amount
  where buyer_total_amount is null;
alter table public.auto_link_orders
  alter column buyer_total_amount set default 2500,
  alter column buyer_total_amount set not null;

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

-- Keep the accounting invariant for all historical and future orders.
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

-- Replace both legacy amount setters because both triggers exist in some installs.
create or replace function public.set_auto_link_order_amounts()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  new.gross_amount := 2500;
  new.platform_fee := 500;
  new.creator_net := 2000;
  new.buyer_total_amount := 2518; -- Rp2,500 + rounded-up 0.7% Cashi admin fee.
  return new;
end;
$$;

create or replace function public.set_bearn_auto_link_order_amounts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.gross_amount := 2500;
  new.platform_fee := 500;
  new.creator_net := 2000;
  new.buyer_total_amount := 2518; -- Rp2,500 + rounded-up 0.7% Cashi admin fee.
  if new.provider is null then new.provider := 'CASHI'; end if;
  return new;
end;
$$;

-- Refresh PostgREST schema cache after migration.
notify pgrst, 'reload schema';
