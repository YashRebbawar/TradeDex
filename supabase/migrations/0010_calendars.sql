-- Calendars the worker fetches: top US economic releases (FXMacroData, from the Fed, BLS, BEA and Treasury
-- schedules) and company earnings dates (FMP). The gold signals block entries around the releases;
-- the Scanner, Watchlist and Planner flag earnings. The browser only reads these tables.

create table public.macro_events (
  user_id     uuid not null references auth.users on delete cascade,
  key         text not null,
  at          timestamptz not null,
  time_known  boolean not null,
  name        text not null,
  kind        text not null,
  top         boolean not null,
  source      text not null default '',
  fetched_at  timestamptz not null default now(),
  primary key (user_id, key)
);

create index macro_events_at on public.macro_events (user_id, at);

create table public.earnings_dates (
  user_id      uuid not null references auth.users on delete cascade,
  symbol       text not null,
  day          date not null,
  eps_estimate numeric(12, 4),
  fetched_at   timestamptz not null default now(),
  primary key (user_id, symbol, day)
);

create index earnings_dates_day on public.earnings_dates (user_id, day);

-- When each feed last worked, and its last error.
create table public.calendar_feeds (
  user_id     uuid not null references auth.users on delete cascade,
  feed        text not null check (feed in ('macro', 'earnings')),
  fetched_at  timestamptz,
  rows        int not null default 0,
  last_error  text,
  updated_at  timestamptz not null default now(),
  primary key (user_id, feed)
);

alter table public.macro_events enable row level security;
alter table public.earnings_dates enable row level security;
alter table public.calendar_feeds enable row level security;

create policy read_own on public.macro_events for select to authenticated using (user_id = (select auth.uid()));
create policy read_own on public.earnings_dates for select to authenticated using (user_id = (select auth.uid()));
create policy read_own on public.calendar_feeds for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.macro_events, public.earnings_dates, public.calendar_feeds from authenticated;
