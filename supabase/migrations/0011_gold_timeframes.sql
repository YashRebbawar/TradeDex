-- Gold signals on 5-minute, 15-minute and 1-hour candles, each with the user's own hours (IST).

alter table public.gold_signals
  add column timeframe text not null default '5min' check (timeframe in ('5min', '15min', '1h'));
alter table public.gold_signals drop constraint gold_signals_user_id_candle_at_setup_side_key;
alter table public.gold_signals add constraint gold_signals_one_per_candle unique (user_id, timeframe, candle_at, setup, side);

-- windows: {"5min": {"on": true, "from": "13:30", "to": "18:30"}, ...} in IST, set on the Gold page (null = defaults).
-- frames: the worker's latest reading per timeframe. backtest: the latest replay per timeframe, from the worker.
alter table public.gold_state
  add column windows  jsonb check (windows is null or jsonb_typeof(windows) = 'object'),
  add column frames   jsonb,
  add column backtest jsonb;

revoke insert, update on public.gold_state from authenticated;
grant insert (user_id, credits_cap, windows), update (credits_cap, windows) on public.gold_state to authenticated;
