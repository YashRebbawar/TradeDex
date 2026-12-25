-- Bitcoin signals and automatic trading on the MT5 DEMO account, from the broker's own candles.
-- Same shape as the gold tables, so the worker's MT5 code serves both.

create table public.btc_state (
  user_id       uuid primary key references auth.users on delete cascade,
  updated_at    timestamptz not null default now(),
  read_at       timestamptz,
  price         numeric(12, 2),
  spread        numeric(10, 2),
  frames        jsonb,                        -- the latest reading per timeframe
  mood          jsonb,                        -- a daily score, shown only: it never decides a trade
  last_error    text,
  -- The user's switches (Bitcoin account page). 15-minute and 4-hour start as signals only.
  mt5_on        boolean not null default true,
  mt5_close_all boolean not null default false,
  trade_frames  text[] not null default '{5min,1h}' check (trade_frames <@ array['5min', '15min', '1h', '4h']),
  mt5_status    jsonb
);

create table public.btc_signals (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  created_at  timestamptz not null default now(),
  candle_at   timestamptz not null,
  timeframe   text not null check (timeframe in ('5min', '15min', '1h', '4h')),
  side        text not null check (side in ('buy', 'sell')),
  setup       text not null,
  entry       numeric(12, 2) not null,
  stop        numeric(12, 2) not null,
  tp1         numeric(12, 2) not null,
  tp2         numeric(12, 2) not null,
  tp3         numeric(12, 2) not null,
  risk        numeric(10, 2) not null,
  spread      numeric(10, 2) not null,        -- the broker's, when the signal came
  reasoning   text not null default '',
  outcome     text not null default 'open' check (outcome in ('open', 'tp1', 'tp2', 'tp3', 'stop', 'expired')),
  outcome_at  timestamptz,
  result_r    numeric(6, 3),                  -- before costs
  -- The paper account: every signal at 0.01 lot (0.01 BTC), after the spread.
  pnl_usd     numeric(10, 2),
  pattern     text,
  lesson      text,
  unique (user_id, timeframe, candle_at)
);
create index btc_signals_recent on public.btc_signals (user_id, created_at desc);

create table public.btc_mt5_trades (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  signal_id   uuid not null unique references public.btc_signals on delete cascade,
  created_at  timestamptz not null default now(),
  timeframe   text not null check (timeframe in ('5min', '15min', '1h', '4h')),
  status      text not null check (status in ('open', 'closed', 'skipped', 'failed')),
  note        text not null default '',
  symbol      text,
  side        text not null check (side in ('buy', 'sell')),
  lots        numeric(8, 2),
  ticket      bigint,
  wanted      numeric(12, 2) not null,
  entry       numeric(12, 2),
  spread      numeric(10, 2),
  sl          numeric(12, 2),
  tp          numeric(12, 2),
  stage       smallint not null default 0,
  opened_at   timestamptz,
  closed_at   timestamptz,
  exit        numeric(12, 2),
  profit      numeric(10, 2),
  closed_by   text check (closed_by in ('stop', 'target', 'time', 'you', 'broker'))
);
create index btc_mt5_trades_recent on public.btc_mt5_trades (user_id, created_at desc);

alter table public.btc_state enable row level security;
alter table public.btc_signals enable row level security;
alter table public.btc_mt5_trades enable row level security;
create policy "own btc state" on public.btc_state for select to authenticated using ((select auth.uid()) = user_id);
create policy "set btc switches" on public.btc_state for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own btc signals" on public.btc_signals for select to authenticated using ((select auth.uid()) = user_id);
create policy "own btc trades" on public.btc_mt5_trades for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.btc_state, public.btc_signals, public.btc_mt5_trades from anon, authenticated;
grant select on public.btc_state, public.btc_signals, public.btc_mt5_trades to authenticated;
grant update (mt5_on, mt5_close_all, trade_frames) on public.btc_state to authenticated;

alter publication supabase_realtime add table public.btc_state, public.btc_signals, public.btc_mt5_trades;
