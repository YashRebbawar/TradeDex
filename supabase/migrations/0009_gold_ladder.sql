-- Gold exit ladder: a third target, the result in R, and a third-target outcome.
-- Signals saved before this keep tp3 null and the old two-target rule.

alter table public.gold_signals
  add column tp3      numeric(10, 2),
  add column result_r numeric(6, 3);

alter table public.gold_signals drop constraint gold_signals_outcome_check;
alter table public.gold_signals add constraint gold_signals_outcome_check
  check (outcome in ('open', 'tp1', 'tp2', 'tp3', 'stop', 'expired'));

update public.gold_signals set result_r = case outcome when 'tp2' then 2 when 'tp1' then 1 when 'stop' then -1 when 'expired' then 0 end
  where outcome <> 'open' and result_r is null;
