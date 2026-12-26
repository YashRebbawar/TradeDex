-- The nightly replay of the gold rules over past prices (worker/desk_worker/replay.py), read by the daily Claude
-- review. Backend only, like gold_skill: the browser cannot read it.
create table public.gold_replay_trades (
  user_id     uuid not null references auth.users (id) on delete cascade,
  at          timestamptz not null,       -- when the signal would have arrived
  timeframe   text not null,
  side        text not null,
  setup       text not null,
  session     text not null,
  ist_block   text not null,              -- e.g. 18:00-21:00
  with_trend  boolean not null,
  confidence  text not null,
  awake       boolean not null,           -- inside the hours in which the worker reads gold live
  result      text not null,              -- tp1, tp2, tp3, stop, expired
  r           numeric not null,           -- before the spread
  risk        numeric not null,           -- points to the stop
  pnl_usd     numeric not null,           -- at 0.01 lot, after the modelled spread
  primary key (user_id, timeframe, at, setup, side)
);
alter table public.gold_replay_trades enable row level security;
revoke all on public.gold_replay_trades from anon, authenticated;

-- How the last replay went: {"at", "from", "to", "trades", "error", "tried_at"}.
alter table public.gold_state add column replay jsonb;
