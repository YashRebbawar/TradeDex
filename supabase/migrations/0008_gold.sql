-- Gold (XAU/USD) signals from the worker, following the xauusd-trading skill's rules.
-- The worker reads Twelve Data candles and writes one state row and the signals it finds;
-- the browser reads them and may change only the daily credit cap. Nothing here places an order.

create table public.gold_state (
  user_id         uuid primary key references auth.users on delete cascade,
  updated_at      timestamptz not null default now(),
  read_at         timestamptz,
  price           numeric(10, 2),
  state           text check (state in ('signal', 'watching', 'neutral', 'no-trade', 'closed')),
  reason          text,
  snapshot        jsonb,
  -- Twelve Data credits: the worker's own count for the UTC day, and the cap the user sets.
  credits_day     date,
  credits_used    int not null default 0,
  credits_cap     int not null default 500 check (credits_cap between 0 and 800),
  exhausted_until timestamptz,
  pace            int,
  last_error      text
);

create table public.gold_signals (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  created_at  timestamptz not null default now(),
  candle_at   timestamptz not null,
  side        text not null check (side in ('buy', 'sell')),
  setup       text not null,
  entry       numeric(10, 2) not null,
  stop        numeric(10, 2) not null,
  tp1         numeric(10, 2) not null,
  tp2         numeric(10, 2) not null,
  risk        numeric(6, 2) not null,
  confidence  text not null check (confidence in ('High', 'Medium', 'Low')),
  checklist   jsonb not null default '[]',
  reasoning   text not null default '',
  outcome     text not null default 'open' check (outcome in ('open', 'tp1', 'tp2', 'stop', 'expired')),
  outcome_at  timestamptz,
  unique (user_id, candle_at, setup, side)
);

create index gold_signals_recent on public.gold_signals (user_id, candle_at desc);

alter table public.gold_state enable row level security;
alter table public.gold_signals enable row level security;

create policy read_own on public.gold_state for select to authenticated using (user_id = (select auth.uid()));
create policy set_cap on public.gold_state for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy add_own on public.gold_state for insert to authenticated with check (user_id = (select auth.uid()));
revoke insert, update, delete on public.gold_state from authenticated;
grant insert (user_id, credits_cap), update (credits_cap) on public.gold_state to authenticated;

create policy read_own on public.gold_signals for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.gold_signals from authenticated;

-- Live updates on the Gold page.
alter publication supabase_realtime add table public.gold_state, public.gold_signals;
