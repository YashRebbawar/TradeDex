-- Phase 3: scanner, watchlist and news, replay odds on plans.

-- Scan runs ------------------------------------------------------------------
-- The worker writes scans; the browser only reads them. started_at and
-- finished_at time each run, for the gate (a scan of 200 names done by 9:55 ET).

alter table public.scan_runs
  add column trading_date date,
  add column started_at   timestamptz,
  add column finished_at  timestamptz,
  add column requested    int not null default 0,
  add column failed       int not null default 0,
  add column cutoff       text,
  add column note         text;

update public.scan_runs
  set trading_date = (as_of at time zone 'America/New_York')::date,
      started_at = as_of, finished_at = as_of
  where trading_date is null;
alter table public.scan_runs alter column trading_date set not null;

create index scan_runs_recent on public.scan_runs (user_id, type, trading_date desc, finished_at desc);

drop policy own_rows on public.scan_runs;
create policy read_own on public.scan_runs for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.scan_runs from authenticated;

-- Watchlist ------------------------------------------------------------------
-- The user adds and removes tickers. Earnings dates are typed in by the user
-- (no free source gives them reliably); the Planner warns when one is today.

alter table public.watchlist
  add column next_earnings date,
  add column note text not null default '' check (length(note) <= 500);

alter table public.watchlist add constraint watchlist_symbol check (symbol ~ '^[A-Z][A-Z.\-]{0,9}$');

-- News -----------------------------------------------------------------------
-- Headlines (Alpaca news) and SEC filings, written by the worker, each story once.

alter table public.news_items
  add column item_id   text,
  add column kind      text not null default 'headline' check (kind in ('headline', 'filing')),
  add column form      text,
  add column items     text[] not null default '{}',
  add column important boolean not null default false,
  add column touches   text[] not null default '{}',
  add column summary   text not null default '',
  add column created_at timestamptz not null default now();

create unique index news_items_one_story on public.news_items (user_id, item_id) where item_id is not null;
create index news_items_by_symbol on public.news_items (user_id, symbol, published_at desc);

-- The browser reads news and may mark an item seen; nothing else.
drop policy own_rows on public.news_items;
create policy read_own on public.news_items for select to authenticated using (user_id = (select auth.uid()));
create policy mark_seen on public.news_items for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke insert, update, delete on public.news_items from authenticated;
grant update (seen) on public.news_items to authenticated;

-- Worker state: when each scheduled job last ran.
alter table public.worker_state
  add column last_daily_scan date,
  add column last_news_check timestamptz;
