-- Phase 2: Planner, Order desk and alerts.

-- Orders ---------------------------------------------------------------------

alter table public.orders
  add column kind          text not null default 'entry' check (kind in ('entry', 'flatten', 'cancel')),
  add column symbol        text not null default '',
  add column checked_at    timestamptz,
  add column broker_status text,
  add column legs          jsonb not null default '[]',
  add column error         text;

alter table public.orders alter column symbol drop default;
alter table public.orders add constraint orders_status check (
  status in ('waiting', 'rejected', 'expired', 'submitting', 'submitted', 'filled', 'canceled', 'failed')
);
-- An approved order always records who approved it and when.
alter table public.orders add constraint approval_recorded check (
  status in ('waiting', 'rejected', 'expired') or (approved_by is not null and approved_at is not null)
);

-- One working entry ticket per symbol at a time.
create unique index orders_one_working_entry on public.orders (user_id, symbol)
  where kind = 'entry' and status in ('waiting', 'submitting');

-- The browser reads orders but never writes them: tickets, approvals and
-- broker results are written only by the web app's server (service role).
drop policy own_rows on public.orders;
create policy read_own on public.orders for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.orders from authenticated;

-- Every status change of an order is logged permanently.
create function public.audit_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    insert into audit_log (user_id, action, detail)
    values (new.user_id, 'order_' || new.status,
            jsonb_build_object('order_id', new.id, 'kind', new.kind, 'symbol', new.symbol,
                               'fingerprint', new.fingerprint, 'broker_order_id', new.broker_order_id,
                               'approved_by', new.approved_by, 'approved_at', new.approved_at, 'error', new.error));
  end if;
  return new;
end $$;

create trigger orders_audit after insert or update on public.orders
  for each row execute function public.audit_order();

-- Alerts -------------------------------------------------------------------------

alter table public.alerts drop constraint alerts_type_check;
alter table public.alerts add constraint alerts_type_check
  check (type in ('above', 'below', 'stop', 'target', 'pct-move', 'time', 'flat-by', 'opening-bell'));
alter table public.alerts
  add column plan_id    uuid references public.plans on delete set null,
  add column note       text not null default '',
  add column created_at timestamptz not null default now(),
  add column error      text;

create index alerts_unfired on public.alerts (user_id) where fired_at is null;

-- Web push subscriptions (one per browser) --------------------------------------

create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users on delete cascade default auth.uid(),
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;
create policy own_rows on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
