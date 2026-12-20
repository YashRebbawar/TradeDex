-- The MT5 demo account trades every gold timeframe, not only 5-minute: each trade keeps its signal's timeframe,
-- which sets its time limit and allows one open trade per timeframe.
alter table gold_mt5_trades add column if not exists timeframe text not null default '5min'
  check (timeframe in ('5min', '15min', '1h'));
update gold_mt5_trades m set timeframe = s.timeframe from gold_signals s where s.id = m.signal_id and m.timeframe <> s.timeframe;
