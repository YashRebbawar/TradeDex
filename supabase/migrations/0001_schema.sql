-- Day Trading Desk: Phase 1 schema.
-- Ten tables from the plan, plus audit_log and worker_state.
-- Every table carries user_id and row-level security, even for one user,
-- so adding users later is safe.

create extension if not exists pgcrypto;

-- Settings ---------------------------------------------------------------

create table public.settings (
  user_id            uuid primary key references auth.users on delete cascade default auth.uid(),
  budget             numeric(12,2) not null default 5000,
  cash_buffer_pct    numeric(5,2)  not null default 10,
  max_loss_per_trade numeric(12,2) not null default 50,
  max_daily_loss     numeric(12,2) not null default 150,
  max_trades_per_day int           not null default 3,
  min_reward_risk    numeric(5,2)  not null default 2,
  entry_window_start time          not null default '09:45',
  entry_window_end   time          not null default '11:30',
  flat_by            time          not null default '15:50',
  paper              boolean       not null default true,
  blocked            text[]        not null default '{}',
  time_zone          text          not null default 'Asia/Kolkata',
  notify_email       text          not null default '',
  sec_user_agent     text          not null default '',
  updated_at         timestamptz   not null default now(),
  constraint limits_positive check (
    budget > 0 and max_loss_per_trade > 0 and max_daily_loss > 0
    and max_trades_per_day > 0 and min_reward_risk > 0
  ),
  constraint window_order check (entry_window_start < entry_window_end)
);

-- Keys are not stored here: key_ref names a Supabase Vault secret that only
-- the server and the worker can read.
create table public.broker_accounts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users on delete cascade default auth.uid(),
  broker       text not null default 'alpaca',
  mode         text not null check (mode in ('paper', 'live')),
  key_ref      text not null,
  last_checked timestamptz,
  unique (user_id, broker, mode)
);

-- Scanner and news (Phase 3) -----------------------------------------------

create table public.watchlist (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users on delete cascade default auth.uid(),
  symbol     text not null,
  source     text not null check (source in ('scanner', 'manual')),
  setup_tag  text,
  added_at   timestamptz not null default now(),
  unique (user_id, symbol)
);

create table public.scan_runs (
  id       uuid primary key default gen_random_uuid(),
  user_id  uuid not null references auth.users on delete cascade default auth.uid(),
  type     text not null check (type in ('daily', 'orb')),
  as_of    timestamptz not null,
  scanned  int not null,
  usable   int not null,
  hits     jsonb not null default '[]'
);

create table public.news_items (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users on delete cascade default auth.uid(),
  symbol       text not null,
  source       text not null,
  title        text not null,
  url          text not null,
  tags         text[] not null default '{}',
  published_at timestamptz not null,
  seen         boolean not null default false,
  unique (user_id, url)
);

-- Plans, orders, fills, trades -----------------------------------------------

create table public.plans (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade default auth.uid(),
  symbol      text not null,
  date        date not null,
  setup       text not null,
  entry       numeric(12,4) not null,
  entry_time  timestamptz,
  or_high     numeric(12,4),
  or_low      numeric(12,4),
  stop        numeric(12,4) not null,
  stop_rule   text,
  target      numeric(12,4) not null,
  target_r    numeric(6,2),
  flat_by     time not null default '15:50',
  replay      jsonb,
  status      text not null default 'draft'
              check (status in ('draft', 'waiting', 'triggered', 'expired', 'sent', 'closed')),
  created_at  timestamptz not null default now(),
  -- Stop and target before entry: a plan without them cannot exist.
  constraint stop_below_entry check (stop < entry),
  constraint target_above_entry check (target > entry)
);

create table public.orders (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users on delete cascade default auth.uid(),
  plan_id         uuid references public.plans on delete set null,
  fingerprint     text not null,
  payload         jsonb not null,
  risk_verdict    text check (risk_verdict in ('PASS', 'BLOCK')),
  risk_reasons    text[] not null default '{}',
  approved_by     uuid references auth.users,
  approved_at     timestamptz,
  broker_order_id text unique,
  status          text not null default 'waiting',
  paper           boolean not null default true,
  created_at      timestamptz not null default now()
);

create table public.fills (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users on delete cascade default auth.uid(),
  broker_fill_id    text not null,
  broker_order_id   text not null,
  order_id          uuid references public.orders on delete set null,
  symbol            text not null,
  side              text not null check (side in ('buy', 'sell')),
  qty               numeric(14,4) not null check (qty > 0),
  price             numeric(12,4) not null,
  filled_at         timestamptz not null,
  leg               text not null check (leg in ('entry', 'stop', 'target', 'flatten', 'manual')),
  paper             boolean not null default true,
  trade_id          uuid,
  unique (user_id, broker_fill_id)
);

create table public.trades (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users on delete cascade default auth.uid(),
  plan_id        uuid references public.plans on delete set null,
  symbol         text not null,
  setup          text not null default 'unplanned',
  date           date not null,
  qty            numeric(14,4) not null,
  planned_entry  numeric(12,4),
  stop           numeric(12,4),
  target         numeric(12,4),
  flat_by        time,
  entry_fill     uuid references public.fills on delete set null,
  exit_fill      uuid references public.fills on delete set null,
  entry_price    numeric(12,4) not null,
  entered_at     timestamptz not null,
  exit_price     numeric(12,4),
  exited_at      timestamptz,
  exit_reason    text check (exit_reason in ('target', 'stop', 'flat-by', 'manual')),
  result_usd     numeric(12,2),
  result_r       numeric(8,2),
  rules_followed boolean,
  rule_breaks    text[] not null default '{}',
  last_price     numeric(12,4),
  last_price_at  timestamptz,
  notes          text not null default '',
  mood           text,
  screenshot_url text,
  paper          boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

alter table public.fills
  add constraint fills_trade_fk foreign key (trade_id) references public.trades on delete set null;

create index trades_user_date on public.trades (user_id, date desc);
create index fills_user_time on public.fills (user_id, filled_at);

-- Alerts (Phase 2) -------------------------------------------------------------

create table public.alerts (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null references auth.users on delete cascade default auth.uid(),
  type      text not null check (type in ('above', 'below', 'stop', 'target', 'pct-move', 'time', 'opening-bell')),
  symbol    text,
  level     numeric(12,4),
  time      time,
  date      date,
  fired_at  timestamptz,
  channel   text not null default 'push' check (channel in ('push', 'email'))
);

-- Audit log and worker state -----------------------------------------------------

-- Approvals, orders, setting changes and paper/live switches, kept permanently:
-- rows can be added but never changed or removed.
create table public.audit_log (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references auth.users on delete cascade default auth.uid(),
  at       timestamptz not null default now(),
  action   text not null,
  detail   jsonb not null default '{}'
);

create table public.worker_state (
  user_id        uuid primary key references auth.users on delete cascade,
  last_fill_sync timestamptz,
  last_fill_id   text,
  last_error     text,
  updated_at     timestamptz not null default now()
);

-- Row-level security ---------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array[
    'settings', 'broker_accounts', 'watchlist', 'scan_runs', 'news_items',
    'plans', 'orders', 'fills', 'trades', 'alerts'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy own_rows on public.%I for all to authenticated
         using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Fills, broker accounts and worker state are written only by the worker
-- (service role); the browser may read fills but not invent them.
drop policy own_rows on public.fills;
create policy read_own on public.fills for select to authenticated using (user_id = (select auth.uid()));

drop policy own_rows on public.broker_accounts;
create policy read_own on public.broker_accounts for select to authenticated using (user_id = (select auth.uid()));

alter table public.worker_state enable row level security;
create policy read_own on public.worker_state for select to authenticated using (user_id = (select auth.uid()));

alter table public.audit_log enable row level security;
create policy read_own on public.audit_log for select to authenticated using (user_id = (select auth.uid()));
create policy add_own on public.audit_log for insert to authenticated with check (user_id = (select auth.uid()));

-- In the browser a trade's notes, mood and screenshot can change; its numbers
-- come only from fills, through the worker.
revoke update on public.trades from authenticated;
grant update (notes, mood, screenshot_url, updated_at) on public.trades to authenticated;
revoke insert, delete on public.trades from authenticated;

-- Changing settings writes an audit row in the same transaction.
create function public.audit_settings() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log (user_id, action, detail)
  values (new.user_id,
          case when tg_op = 'UPDATE' and old.paper is distinct from new.paper
               then 'paper_live_switch' else 'settings_change' end,
          jsonb_build_object('old', case when tg_op = 'UPDATE' then to_jsonb(old) end, 'new', to_jsonb(new)));
  new.updated_at := now();
  return new;
end $$;

create trigger settings_audit before insert or update on public.settings
  for each row execute function public.audit_settings();

-- Phase 4 gate: live stays locked until 40+ closed paper trades average above 0R.
create function public.enforce_live_gate() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int; avg_r numeric;
begin
  if new.paper = false and (tg_op = 'INSERT' or old.paper = true) then
    select count(*), avg(result_r) into n, avg_r
      from trades where user_id = new.user_id and paper and exit_price is not null and result_r is not null;
    if n < 40 or coalesce(avg_r, 0) <= 0 then
      raise exception 'Live trading is locked: % of 40 paper trades reviewed, average R %', n, coalesce(round(avg_r, 2), 0);
    end if;
  end if;
  return new;
end $$;

create trigger settings_live_gate before insert or update of paper on public.settings
  for each row execute function public.enforce_live_gate();
