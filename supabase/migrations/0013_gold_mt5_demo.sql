-- Automatic trading of the 5-minute gold signals on an MT5 DEMO account, through the bridge on the Sprite.
-- The worker refuses any account MT5 does not report as a demo account.

-- mt5_on and mt5_close_all are the user's switches (Gold account page). mt5_status is the worker's:
-- {"at", "connected", "demo", "company", "server", "login", "currency", "balance", "equity", "symbol",
--  "bid", "ask", "error", "paused"}.
alter table public.gold_state
  add column mt5_on        boolean not null default false,
  add column mt5_close_all boolean not null default false,
  add column mt5_status    jsonb;

grant insert (mt5_on, mt5_close_all), update (mt5_on, mt5_close_all) on public.gold_state to authenticated;

create table public.gold_mt5_trades (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users on delete cascade,
  signal_id   uuid not null unique references public.gold_signals on delete cascade,
  created_at  timestamptz not null default now(),
  status      text not null check (status in ('open', 'closed', 'skipped', 'failed')),
  note        text not null default '',          -- why it was skipped or failed, or how it closed
  symbol      text,
  side        text not null check (side in ('buy', 'sell')),
  lots        numeric(8, 2),
  ticket      bigint,
  wanted      numeric(10, 2) not null,            -- the signal's entry
  entry       numeric(10, 2),                     -- the fill
  spread      numeric(8, 2),                      -- ask minus bid at the order, dollars an ounce
  sl          numeric(10, 2),
  tp          numeric(10, 2),
  stage       smallint not null default 0,        -- 0 at entry, 1 stop moved to entry, 2 stop moved to the first target
  opened_at   timestamptz,
  closed_at   timestamptz,
  exit        numeric(10, 2),
  profit      numeric(10, 2),                     -- dollars, with swap and commission
  closed_by   text check (closed_by in ('stop', 'target', 'time', 'you', 'broker'))
);

create index gold_mt5_trades_recent on public.gold_mt5_trades (user_id, created_at desc);

alter table public.gold_mt5_trades enable row level security;
create policy "own mt5 trades" on public.gold_mt5_trades for select to authenticated using ((select auth.uid()) = user_id);
grant select on public.gold_mt5_trades to authenticated;
alter publication supabase_realtime add table public.gold_mt5_trades;
