-- Phase 4: trade reviews, the weekly report, and the live switch behind its gate.

-- Reviews ------------------------------------------------------------------------
-- A trade counts toward the live gate once you have reviewed it in the Journal.
-- The browser may set or clear reviewed_at; the numbers still come only from fills.

alter table public.trades add column reviewed_at timestamptz;

grant update (reviewed_at) on public.trades to authenticated;

create index trades_user_paper_closed on public.trades (user_id, paper, exited_at) where exit_price is not null;

-- Weekly report ------------------------------------------------------------------
-- The worker emails the report each Saturday morning IST, once per week.

alter table public.worker_state add column last_weekly_report date;

-- The live gate ------------------------------------------------------------------
-- Live trading stays locked until all of these hold:
--   * 40 or more closed paper trades reviewed in the Journal;
--   * the average R of every closed paper trade with a stop is above 0
--     (all of them, not only the reviewed ones, so no cherry-picking);
--   * the first closed paper trade is at least 30 days old (a month of results);
--   * the session switching to live signed in with its second factor (aal2).
-- Going back to paper is always allowed.

create or replace function public.enforce_live_gate() returns trigger
language plpgsql security definer set search_path = public as $$
declare reviewed int; avg_r numeric; first_exit timestamptz;
begin
  if new.paper = false and (tg_op = 'INSERT' or old.paper = true) then
    select count(*) filter (where reviewed_at is not null), avg(result_r), min(exited_at)
      into reviewed, avg_r, first_exit
      from trades
     where user_id = new.user_id and paper and exit_price is not null and result_r is not null;
    if reviewed < 40 or coalesce(avg_r, 0) <= 0 or first_exit is null or first_exit > now() - interval '30 days' then
      raise exception 'Live trading is locked: % of 40 paper trades reviewed, average R %, paper results since %',
        reviewed, coalesce(round(avg_r, 2), 0), coalesce(first_exit::date::text, 'none');
    end if;
    if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
      raise exception 'Live trading needs a session signed in with its second factor';
    end if;
  end if;
  return new;
end $$;
