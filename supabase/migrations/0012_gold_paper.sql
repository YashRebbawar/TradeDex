-- Paper trading of the gold signals on a simulated Exness Standard account, the lessons from each trade,
-- the rules learned from them, and the backend-only skill file kept by the daily Claude review.

create table public.gold_paper_trades (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  signal_id   uuid not null unique references public.gold_signals (id) on delete cascade,
  timeframe   text not null,
  side        text not null check (side in ('buy', 'sell')),
  setup       text not null,
  opened_at   timestamptz not null,
  entry       numeric not null,          -- the signal's price (mid)
  spread      numeric not null,          -- modelled spread in dollars per ounce at entry
  lots        numeric not null,          -- 0.01 lot = 1 ounce
  risk_usd    numeric not null,          -- loss at the stop, spread included
  balance_before numeric not null,
  status      text not null default 'open' check (status in ('open', 'closed')),
  closed_at   timestamptz,
  result      text,                      -- tp1, tp2, tp3, stop, expired
  r           numeric,                   -- before costs
  pnl_usd     numeric,                   -- after the spread
  mae         numeric,                   -- worst move against, in points
  mfe         numeric,                   -- best move in favour, in points
  minutes     integer,
  context     jsonb not null default '{}'::jsonb,  -- session, IST block, trend, ATR, confidence at entry
  tags        text[] not null default '{}',
  went_well   text,
  went_wrong  text,
  learned     text,
  lesson_by   text check (lesson_by in ('rules', 'claude')),
  lesson_at   timestamptz
);
create index on public.gold_paper_trades (user_id, opened_at desc);

create table public.gold_rule_changes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  made_at    timestamptz not null default now(),
  rule       jsonb not null,             -- e.g. {"block": {"setup": "Support bounce", "from": "00:00", "to": "06:00"}}
  reason     text not null,
  evidence   jsonb not null default '{}'::jsonb,  -- before/after numbers, in-sample and out-of-sample
  status     text not null default 'active' check (status in ('active', 'reverted')),
  reverted_at timestamptz,
  made_by    text not null default 'claude'
);

-- learning: group scores from closed paper trades; rules: the learned rules the worker applies.
-- paper: account settings ({"start": 100, "lots": 0.01}).
alter table public.gold_state add column learning jsonb, add column rules jsonb, add column paper jsonb;

-- The skill file lives here and in the repository only: the browser cannot read it.
create table public.gold_skill (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  body       text not null,
  updated_at timestamptz not null default now()
);

alter table public.gold_paper_trades enable row level security;
alter table public.gold_rule_changes enable row level security;
alter table public.gold_skill enable row level security;
create policy "own paper trades" on public.gold_paper_trades for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rule changes" on public.gold_rule_changes for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.gold_paper_trades, public.gold_rule_changes, public.gold_skill from anon, authenticated;
grant select on public.gold_paper_trades, public.gold_rule_changes to authenticated;

alter publication supabase_realtime add table public.gold_paper_trades;
