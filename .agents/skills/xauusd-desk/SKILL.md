---
name: xauusd-desk
description: The Day Trading Desk's own XAU/USD (gold) rules as they run live, what its paper account has learned from each trade, and the log of every rule change. Kept up to date by the daily Claude review. Use when analysing, reviewing or changing the desk's gold signals.
---

# XAU/USD desk rules (learned)

Backend only: never shown in the web app. The daily Claude review (docs/gold-daily-review.md) rewrites the
sections "Findings", "Learned rules" and "Change log"; the base rules change only with the worker code.

## Base rules (worker/desk_worker/gold.py)

From the `xauusd-trading` skill, on 5-minute candles with the 15-minute trend as the filter:

- Structure first: swing highs and lows on the last 61 candles; a level counts within 2 points.
- Setups: support bounce, resistance rejection, stop-hunt reversal (sweep of 3-12 points that closes back).
- A confirming candle at the level (wick of rejection); RSI, stochastic and CCI are context only.
- Trend filter: a setup against the 15-minute trend is only "watching".
- Stop behind the wick, 5 to 8 points; wider means no signal.
- Exit ladder: 40% at 1.5R (stop to entry), 30% at 2.5R (stop to the first target), 30% at 4R; anything left after 4 hours closes at the market.
- Hard no-trade gates: 5-minute ATR above 8, 15-minute ATR above 20, 21:00-22:00 UTC rollover, top US releases (calendar windows), stale candles, estimated wide spread (reopens, Friday close, a candle of 3x ATR).
- 15-minute and 1-hour versions exist (scaled stops 9-14 and 18-28 points) but are off; the user chose 5-minute only.

## Paper account

Simulated Exness Standard account: $100 start, 0.01 lot (1 ounce, $1 a point), no commission, spread
modelled by time of day ($0.22 an ounce in London and New York, $0.32 in Asia, $0.60 around reopens, doubled
near top releases). Results are judged in dollars after the spread. A trade opens only if the balance covers
the loss at the stop. Signals only: nothing goes to a broker (RBI: practice, not money).

## Findings

Backtest, 6 May to 18 December 2026, before any paper trades:

- 5-minute: about 6 signals a weekday, 39% closed ahead, -0.02R a trade before costs, -0.21R after 1 point.
  No IST 3-hour block was positive after costs; 12:00-15:00 IST was the least bad (-0.06R).
- 48 rule variants (stops, targets, hours) found no edge in May-October; London only was the least bad.
- 15-minute: -0.11R after 1 point; 15:00-21:00 IST positive (+0.15R) on 92 and 59 signals.
- 1-hour: +0.06R after 1 point on 148 signals; too few per block to trust.

Paper trades: none yet.

## Learned rules

None yet. Rules the worker applies live sit in gold_state.rules as {"block": [...]}; each entry may name
setup, timeframe, side, session, from/to (IST), against_trend, and a "why".

## Change log

- 2026-12-18: skill created; paper account started at $100.
