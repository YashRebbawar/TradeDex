# Day Trading Desk

A private web app that runs one day trade from setup to exit and keeps an honest record of every trade. This repository holds **Phase 1 (the Journal MVP)**, **Phase 2 (planning and placing orders)**, **Phase 3 (scanner, watchlist, news and replay odds)** and **Phase 4 (review and the locked live switch)** from the website plan, plus **Phase 5: running it for real** (hosting, two-step sign-in) and Phases 6–8 (live updates, the watchdog, replay history for every setup).

Phase 1:

- Supabase schema for all ten tables, plus an audit log, with row-level security on every table
- Sign-in with email and password, with a TOTP second factor enforced once enrolled
- **Settings** with budget and limits (validated on the server; live trading locked)
- A **worker** that syncs Alpaca fills every minute and turns them into trades, measured in R
- **Today**: market clock in New York time and IST, open positions between stop and target, limits used, flat-by countdown, closed trades
- **Journal**: every trade with plan vs. actual, slippage, rule breaks, notes and mood, filters, CSV export
- **Review**: win rate and average R per setup, equity curve and drawdown in R, rule breaks, progress to the live gate

Phase 2:

- **Planner** (`/plan`, `/plan/SPY`): setup, entry (buy on the break with a stop-limit, or buy at a limit), the opening range loaded from Alpaca, a stop rule (range midpoint, range low, price, percent, ATR), a target (1R, 2R, 3R or a price), flat-by time, the size and what decided it, and the full risk check before anything is sent
- **Order desk** (`/orders`): each ticket waits for its own **Approve**. Approve runs the risk check again, checks the ticket is unchanged (fingerprint), and sends that one bracket order to Alpaca **paper**. Reject, cancel a working entry, and **Close position** (cancel the stop and target, then sell at market)
- **Alerts** (`/alerts`): price above/below, stop, target and flat-by rules, sent by the worker as web push, with email as the fallback
- Review shows the Phase 2 gate: 10 paper trades, none without an approved ticket

Phase 3:

- **Scanner** (`/scanner`): the worker's pre-market scan on daily closes (20-day breakout, bull flag, reclaimed 20-day average, oversold, oversold bounce) and an opening-range scan on 5-minute bars at every 5-minute cutoff from 9:50 ET to the end of your entry window, with trigger time, range, % over the high and volume against the range's bars. Filters for price, volume, sector, setup and your watchlist. A hit is marked **stale** once the price moves on: a breakout 1% past its close or back inside the range, a daily setup 3% from its close, anything from an earlier day. Each hit has **Add to watchlist** and **Plan this** (the Planner opens with the setup, range and entry filled in)
- **Watchlist** (`/watchlist`): last price, % from yesterday's close and a **MOVING** flag at 3% or more; headlines (Alpaca news) and SEC 8-K filings newest first, tagged earnings, deal, halt, legal or analyst, each story once; the next earnings date you type, with a warning when it is today
- **Replay** (Planner step 3): 10,000 simulated sessions built from the symbol's own recent full 5-minute sessions (about 60, at least 20), plus the same rule replayed on about a year of real sessions for every setup, shown as odds and a one-line verdict and labelled as a simulation. Seeded, so the same plan gives the same numbers. The result is saved with the plan and shown on the ticket at the Order desk
- Scanner and Review show the Phase 3 gate: the first opening-range scan of a day covers 200 names and finishes by 9:55 ET

Phase 4:

- **Weekly report** on Review: any week, Monday to Friday by the New York trading day of the entry, with paper and live kept apart. It shows trades, win rate, average and total R and dollars, best and worst trade, each setup, rule breaks, replay odds against what happened, and how many of the week's trades you have reviewed. The worker emails the same report each **Saturday from 08:00 IST**, once per week (the Python port in `worker/desk_worker/report.py` is tested against the same fixture as the app, `tests/fixtures/weekly.json`)
- **Rule-break tracking**: every break by kind (trades without a stop, limits overridden, late exits), how often, the R of those trades, the last time, and a count per week for 8 weeks
- **Replay vs. real**: for closed trades whose plan carried replay odds, the targets and stops the replay expected against what happened, the predicted and actual average R, and a Brier score, with a plain note on how little a few trades say
- **Reviews in the Journal**: **Mark reviewed** on each closed trade, and a filter for unreviewed ones. Only the review date can be written from the browser; the numbers still come from fills
- **The live switch**, built but locked until the gate passes: 40 or more closed paper trades reviewed, an average above 0R over **all** closed paper trades with a stop (not only the reviewed ones), and at least 30 days of paper results. Settings shows the checklist; once it passes, you type `GO LIVE` from a session signed in with your second factor. The database trigger checks the gate and the second factor again. Going back to paper is always one click, and both switches are in the audit log
- **Paper and live kept apart**: separate key variables, a separate broker client per account, tickets that carry their account (a paper ticket cannot be approved once the desk is live, and the reverse), exits sent to the account that holds the position, trades grouped by account, and a red LIVE banner on every page while the desk is live
- **Connection test** in Settings for the paper and live keys (reads buying power, places nothing)

Phase 5 (running it for real):

- **Two-step sign-in** in Settings: set up an authenticator app (QR code or setup key, then a code to confirm). Every sign-in then asks for a code, and only a session signed in with it can switch to live
- **Hosting on a Sprite** (`deploy/sprite/`): the web app and the worker as two services on one small machine, behind the Sprite's own sign-in. Secrets go in through a one-time setup form on the Sprite's URL, into a file only the services read (mode 600); web-push keys are made on the machine. The worker finds your user by the sign-in email and creates your Settings row
- Migration `0005_lock_trigger_functions.sql`: the audit and live-gate trigger functions can no longer be called over the API (clears Supabase's security advisor)

Phase 6 (the known gaps):

- **Live updates** on Today and the Order desk: when the worker records a fill, a trade, an order or an alert, Supabase Realtime tells the browser and the page reloads its data (a "Live" dot shows the connection). Realtime keeps row-level security, so a session hears only its own rows. Migration `0006_realtime.sql` adds the tables to Realtime
- **Plans from your trader skills**: on the Planner, **Import a plan from your trader skills** takes the `trader/plan.json` that trader-exit writes (paste it or pick the file). The desk checks it with its own rules (stop below entry, target above, the earlier flat-by of the two, no older than 30 days) and saves it as a waiting plan. A trade you then place with trader-broker gets that setup, stop and target in the Journal. The Planner opens filled in; if you send the ticket from the desk instead, the imported plan is retired so fills match one plan only. Nothing is sent to the broker by the import
- **Market calendar from Alpaca**: holidays and early closes come from Alpaca's `/v2/calendar` (read at most twice a day by the web app and the worker), for the clock, risk checks, tickets and scans. The fixed lists are kept only as the fallback when Alpaca cannot be read or for dates its calendar does not cover yet

Phase 7 (the watchdog):

- **Two watchers.** The worker checks what it can see each minute during the trading day: fills not syncing for 10 minutes, the broker holding a different position from the desk's open trades (after 3 minutes, so a fill still on its way is not a false alarm), and a position still open after flat-by (or 10 minutes before an early close). Supabase checks the worker from outside: a `pg_cron` job every 5 minutes opens a "worker stopped" incident when the worker has not reported in for 10 minutes while the market is open, and emails you through Resend with `pg_net`, so that message gets out even with the Sprite down
- **One message per problem.** Each kind of incident stays open until it clears, then closes by itself. Problems show in a banner on every page and in **Settings, Health**, with what was sent and why not if nothing was
- **Health panel** in Settings: when the worker last reported in, synced, scanned and checked news, the last backup, how far the Alpaca calendar reaches, open and recently cleared problems, and a **Send a test email** button that goes the database's way
- **Backups**: **Download a backup now** in Settings gives all your desk data as one JSON file (no keys in it). The worker also writes a copy each trading day after 17:00 New York to `~/desk-config/backups` on the Sprite and keeps 14
- The worker copies `RESEND_API_KEY` and `ALERT_EMAIL_FROM` into Supabase Vault when it starts, for the database's emails, and ends its read transaction before it sleeps (an open one blocked schema changes)
- Migration `0007_watchdog.sql`

Phase 8 (the replay for every setup):

- **History for every setup.** The replay's history line used to know the opening-range breakout only. It now replays every setup on about a year (some 250) of the symbol's real sessions. A **level** counts every session. A **20-day breakout**, **bull flag**, **reclaimed 20-day average** or **oversold bounce** counts only the days after a close the scanner would have flagged (the scanner's own daily rules, ported to TypeScript and tested against the Python scanner on 120 price series). Each day the entry sits at the plan's distance from the prior close, with the plan's stop % and target R. A buy above the prior close fills when the price trades through it, or not at all if the stock opens more than 0.2% past it (the gap is counted and said). A buy at or under the prior close fills like a limit order
- The line says how many sessions were looked at and how many qualified, and calls anything under 10 trades an anecdote, not odds
- The 10,000 simulated sessions still come from the last ~60 sessions only; the history uses the longer year

## Try it in demo mode

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no Supabase settings the app runs on in-memory sample trades (clearly labelled), including the plan's IBIT example: entry 25.75, stop 25.57, target 26.11, 145 filled at 25.74. Orders in demo mode go to a simulated broker: limit entries fill at once at their limit, stop-limit entries stay working. Demo data resets when the server restarts.

## Set up for real

1. **Supabase**: create a project, then run `supabase/migrations/0001_schema.sql`, `0002_phase2_orders_alerts.sql`, `0003_phase3_scanner_news.sql`, `0004_phase4_review_live.sql`, `0005_lock_trigger_functions.sql`, `0006_realtime.sql` and `0007_watchdog.sql`, in that order (SQL editor or `supabase db push`). In Auth settings turn off sign-ups, create your user, enable TOTP MFA, and set the session time-box to 12 hours.
2. **Web app**: copy `.env.example` to `.env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `ALLOWED_EMAIL`. For Phase 2 add:
   - `SUPABASE_SERVICE_ROLE_KEY`: the server writes orders with it; the browser can only read them
   - `ALPACA_PAPER_KEY_ID` and `ALPACA_PAPER_SECRET_KEY`: your Alpaca **paper** keys. The app's broker client talks only to `paper-api.alpaca.markets`
   - `ALPACA_FEED`: `iex` (free) or `sip`
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`: for web push. Make a key pair with `npx web-push generate-vapid-keys`; the private half goes to the worker

   Deploy to Vercel with the same variables. Sign in, open Settings, and save once (the worker needs that row).
3. **Worker**: on Railway, Fly.io or any small server:

   ```bash
   cd worker
   pip install -r requirements.txt
   python -m desk_worker.main
   ```

   Set `DATABASE_URL` (the Supabase direct connection string), `DESK_USER_ID` (your user's id from Supabase Auth), and your Alpaca **paper** keys as `ALPACA_KEY_ID` / `ALPACA_SECRET_KEY`. The loop syncs each minute from 04:00 to 20:30 New York time on weekdays; `--once` runs a single sync for a cron job. The worker refuses to start with `ALPACA_PAPER=false`.

   For the scanner and news (Phase 3) the worker uses the same Alpaca keys. Each weekday it runs the daily scan once from 07:00 ET and the opening-range scan at each 5-minute cutoff from 9:50 ET, once each, and reads news every 15 minutes from 07:00 to 16:30 ET for your watchlist, open positions, today's plans and working tickets. Set `SEC_USER_AGENT` (or fill it in Settings) to a name and email, as the SEC asks, to also read 8-K filings; without it only headlines are read. `SCAN_UNIVERSE` points to another CSV of `symbol,name,sector` if you do not want the 244 names in `worker/desk_worker/data/universe.csv`; your watchlist is always added. `python -m desk_worker.main --scan orb` (or `daily`) runs one scan now. The web app needs `ALPACA_PAPER_KEY_ID` / `ALPACA_PAPER_SECRET_KEY` for quotes and the replay's 5-minute bars.

   For the weekly report (Phase 4) set your email in Settings plus `RESEND_API_KEY` and `ALERT_EMAIL_FROM`; `APP_URL` (your deployed address) adds a link to the week on Review. The loop sends it from Saturday 08:00 IST and records the week as done even when email is not set up, since the report is always on Review. `python -m desk_worker.main --report` emails the last full week now; `--report 2026-12-07` a given week.

   For alerts also set `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address), and for the email fallback `RESEND_API_KEY` and `ALERT_EMAIL_FROM`. Each minute, after the sync, the worker checks open alert rules against Alpaca snapshots. It marks an alert as fired before sending it, so one alert never rings twice. The worker never places, changes or cancels an order.

4. **Live, only after the paper review.** When Settings shows the gate passed, add your Alpaca **live** keys as `ALPACA_LIVE_KEY_ID` / `ALPACA_LIVE_SECRET_KEY` to the web app (it sends approved live orders to `api.alpaca.markets`) and the same two to the worker (it reads live fills, GET only). Keep the paper keys: Review and the gate keep counting paper. Then switch on the Settings page.

### Or: everything on one Sprite

On a new Sprite, clone this repository to `~/desk`, then run `deploy/sprite/bootstrap.sh <supabase url> <anon key> <sprite url>`. It makes web-push keys on the machine, writes the public settings to `~/desk-config/public.env`, installs the worker's packages and builds the app. Add two services: `http` (port 8080) running `deploy/sprite/run-web.sh`, and `worker` running `deploy/sprite/run-worker.sh`. Until `~/desk-config/secrets.env` exists, the Sprite's URL shows a setup form for your sign-in email, the Supabase service role key, the database connection string (Session pooler) and the Alpaca paper keys; after saving it restarts into the app. To change a secret, delete `secrets.env` and restart `http`. To add the optional email or SEC keys later, create `~/desk-config/add-keys` and restart `http`: the form shows only those fields, keeps everything else, and the worker restarts itself to use them. Email needs a sender on a domain you verified in Resend. A Sprite sleeps 30 seconds after the last request or keep-awake hold, and running services don't count, so run `deploy/sprite/automations.sh` once: it wakes the Sprite on weekdays before 04:00 New York time and on Saturday morning for the report, and the worker then holds it awake while it has work (04:00 to 20:30 ET). Create your user in Supabase (Authentication, Users, Add user, auto-confirm) and turn off new sign-ups first.

## How trades are built

The worker reads Alpaca FILL activities, stores them in `fills` (idempotent on the broker's fill id) and rebuilds the last seven days of trades. A trade is one round trip from flat to flat for a symbol in one account (paper or live). Its stop and target come from a saved plan for that symbol and day, or else from the entry's bracket-order legs. Without a stop it gets no result in R and is flagged **No stop set**.

Rule breaks recorded per trade: no stop, risk at the stop over the max loss per trade, entry outside the entry window, over the trades-per-day limit, exit more than 0.1R beyond the stop, held past flat-by, held overnight.

## Safety rules already enforced

- **No order without a yes.** A ticket reaches Alpaca only from the Approve button on that one ticket. There is no batch approval, and nothing in the worker or any background job can send an order. On Approve the server checks, in order: the ticket is still waiting, it is for today, its fingerprint matches what you saw, fewer than 5 sends in the last minute, and a fresh risk check passes. It then claims the ticket in one conditional update, writes the audit row, and sends the order with the ticket's id as Alpaca's `client_order_id`, so a retry cannot place it twice.
- **The database backs this up.** Browsers can read orders but not write them. An order cannot leave "waiting" without an approver and time recorded, there can be only one working entry per symbol, and every status change writes an audit row.
- **Stop and target before entry.** Every entry is a bracket order with its stop and target attached; the risk check refuses a ticket without both, or with reward:risk under your minimum.
- **Limits block entries, never exits.** Close position checks only that the position exists and the quantity is not larger. It still needs its own Approve.
- **No single-leg cancel.** Cancelling one leg of an Alpaca bracket cancels the whole group, which would leave the position without its stop. The desk offers only Cancel entry (before it fills) and Close position.
- **Paper by default; live is locked behind the gate.** The app and the database trigger both refuse live until 40+ reviewed paper trades, an average above 0R over every closed paper trade with a stop, a month of paper results, and a second-factor session. Demo mode never trades live. Each ticket names its account, and the risk check refuses it if the desk has switched since. The worker reads live fills but its Alpaca client can only make GET requests, and `ALPACA_KEY_ID` must be paper keys (`ALPACA_PAPER=false` is refused).
- **Keys never reach the browser.** Alpaca keys live only in server environment variables, paper and live in separate ones, and are never logged. The worker's Alpaca client can only make GET requests.
- **Numbers come from fills.** Signed-in users can edit a trade's notes, mood and screenshot only. Fills and broker accounts are read-only from the browser.
- **Audit log.** Every settings change and paper/live switch writes an audit row that cannot be edited or deleted.

## Tests

```bash
npm test                                         # R math, market clock, review stats, plan math, sizing, risk check, replay, scanner helpers, weekly report, rule breaks, live gate
cd worker && pip install -r requirements-dev.txt && python -m pytest   # trade builder, Alpaca mapping, alert rules, scans, news, weekly report and its Saturday timing
```

## Gold signals (XAU/USD)

The Gold signals page shows spot gold scalping signals, made by the worker from Twelve Data candles with the rules of the `xauusd-trading` skill (in `.agents/skills/`): structure first (5-minute swing highs and lows), a confirming candle (support bounce, resistance rejection or stop-hunt reversal), the 15-minute trend as a filter, and the skill's hard no-trade gates (5-minute ATR above 8, 15-minute ATR above 20, the 21:00-22:00 UTC rollover, top US data releases, stale candles, and a spread block). The release gate follows the calendar below: no entries from 15 minutes before to 15 minutes after CPI, payrolls, PCE, GDP, retail sales and similar, from 30 minutes before to 60 minutes after an FOMC rate decision (the press conference included), and 5 minutes before to 15 after other high-impact items with a time, such as the FOMC minutes. Without a calendar fetched in the last 36 hours, it falls back to a fixed 08:25-08:45 New York window. The spread block is an estimate, because the free plan has no bid and ask: it stops signals in the first hour after the Sunday open, the last 15 minutes before the Friday close, the first 15 minutes after each daily reopen, and after a 5-minute candle of at least 3 times the ATR. A signal has an entry at the close, a stop of 5 to 8 points behind the wick, and an exit ladder: close 40% at 1.5R and move the stop to entry, 30% at 2.5R and move the stop to the first target, and the last 30% at 4R. Whatever is left after 4 hours closes at the market. The worker pushes the signal to your phone once and later records how far down the ladder it got and the result in R. Signals from before the ladder keep their 1R and 2R targets. Signals only: nothing goes to a broker, and the desk's orders stay US stocks and ETFs.

**Timeframes and hours.** The same rules also run on 15-minute candles (1-hour trend filter, stop 9 to 14 points, ATR limits 14 and 28, open for 12 hours) and on 1-hour candles made from the 15-minute ones (4-hour trend filter, stop 18 to 28 points, ATR limits 28 and 56, open for 48 hours). These sizes are the 5-minute skill's scaled up by how far gold moves in each candle; the skill itself only defines the 5-minute rules. Under "Timeframes and hours" on the Gold page, each timeframe has an on/off switch and its own IST hours (from inclusive, to exclusive; a range like 22:00-02:00 runs past midnight; the same time twice means all day). Out of the box only the 5-minute signals are on, all day. The worker still reads every timeframe and shows its latest reading. A signal outside your hours is held back: it is not saved or pushed. The worker only runs 04:00-20:30 New York on weekdays (14:30-07:00 IST in winter, 13:30-06:00 in summer), so hours outside that send nothing. The extra timeframes cost no credits: the 15-minute request asks for 700 candles instead of 40, and it is still one credit.

**The key.** Put `TWELVE_DATA_API_KEY` in the Sprite's secrets file through the setup form: create `~/desk-config/add-keys`, restart `http`, open the Sprite's address and paste the key. It is never in the browser, the repository or `public.env`; the web app unsets it at start.

**The price shown.** The big number is a live quote from TradingView's public scanner (OANDA's feed, polled every 3 seconds while the tab is open, display only), above TradingView's own chart. When it stops moving the page says so. The last 5-minute candle close (Twelve Data spot), which the signals use, is listed under it. Gold futures (COMEX GC1!, and GOLD on some charts) trade about 20 points above spot, so compare with an XAUUSD spot chart.

**Checking the rules.** `python -m desk_worker.backtest --cache ~/bt` replays the rules over the last ~17 days of 5-minute candles (2 credits, then none with the cache) and prints the result per trade for several costs, by setup and by confidence. Over 6 May to 18 December 2026 (7 months, 969 signals in the hours the worker is awake) the rules closed ahead 37-39% of the time and lost about 0.25R a trade at 1 point of cost; before any cost they were about break-even. 48 variants were tried (stops of 5-8 points, 8-12 points or 1.5x ATR; the ladder or one target at 1R, 1.5R or 2R; all hours, London plus the overlap, London only, or no New York afternoon), chosen on May to mid-October and checked on the last two months. None made money in the first period at 1 point of cost. The least bad was London only (08:00-13:00 UTC): -0.15R a trade, then about -0.01R in the last two months. The signals have no edge as written: use them for practice, not money. `--all-hours --save` replays every timeframe over all hours and stores the results, by 3-hour block of the IST day, for the Gold page, so you can choose each timeframe's hours from what they did. Treat a block with few signals as noise.

**Nightly replay.** After gold's daily close (17:05 New York, weekdays) the worker starts `python -m desk_worker.replay` as a separate low-priority process: it tops up its own eight months of candles in `~/desk-config/gold-history` (about 15 credits the first time, then 2), replays the live rules and saves every trade to `gold_replay_trades` for the daily Claude review (`docs/gold-daily-review.md`), which can only add or drop a rule that this history supports. The totals by time of day on the Gold page come from the same run. How it went is in `gold_state.replay`.

**Credits.** The free plan gives 800 credits a day (reset 00:00 UTC) and 8 a minute; one candle request is one credit. The worker asks for 5-minute candles after each 5-minute close and 15-minute candles after each quarter hour, at most 16 an hour, only while gold is open and the worker is awake (04:00-20:30 New York on weekdays): about 250 on a full day. It keeps its own count against the cap set on the page (default 500, leaving 300 for using the skill by hand), halves its pace when the rest of the day would not fit, and stops until 00:00 UTC at the cap or when Twelve Data says the credits are gone.

**Hosting on one Ubuntu server (Azure or similar).** `deploy/azure/install.sh` puts the whole desk on one Ubuntu 24.04 x64 server with a public DNS name, ports 22, 80 and 443 open, and at least 4 GB of memory (Azure Standard_B2s): 4 GB of swap, Node.js 22, WineHQ devel, the Windows Python and Exness MT5 build in `~/.mt5`, the bootstrap build, three systemd services (`desk-web`, `desk-worker`, `desk-mt5`, running the same `deploy/sprite/run-*.sh` scripts) and Caddy for HTTPS with a Let's Encrypt certificate. Clone the repository to `~/desk`, then run `bash deploy/azure/install.sh YOUR-DNS-NAME` as the login user; it takes about 20 minutes and is safe to run again. Because the address is public, the setup form asks for a one-time code that the installer prints in the terminal (`~/desk-config/setup-code`). Logs: `journalctl -u desk-worker -f` (or `desk-web`, `desk-mt5`).

**MT5 demo account (automatic).** The Gold account page can trade every gold signal (5-minute, 15-minute and 1-hour) on a MetaTrader 5 **demo** account, with no click per order once you turn it on. The MT5 terminal runs under Wine on the Sprite (`mt5` service, `deploy/sprite/run-mt5.sh`) with a small bridge (`deploy/mt5/bridge.py`) that only listens on 127.0.0.1 and needs a token from `~/desk-config/mt5.token`. Both the bridge and the worker (`worker/desk_worker/mt5.py`) refuse any account MT5 does not report as a demo account. Add the demo login with the setup form's optional keys (`MT5_LOGIN`, `MT5_PASSWORD`, `MT5_SERVER`); the web app never sees them and the worker never sees the password. Limits: 0.01 lot, one open trade per timeframe, no new trades after 3 losses or a 6% drop in an IST day, no order when the spread is above $0.80, the signal is over 5 minutes old or price has run 30% of the risk past the entry. The broker holds the stop and the third target; the worker moves the stop to entry past the first target and to the first target past the second, and closes a trade still open at its signal's time limit (4 hours for 5-minute, 12 for 15-minute, 48 for 1-hour). One-time install on the Sprite: WineHQ's `winehq-devel` (Wine 12; Ubuntu's Wine 10 trips MT5's "debugger found" check), Xvfb, the Windows Python 3.11 embeddable zip in `C:\Python311` (the installer crashes under Wine) with `numpy==1.26.4` (numpy 2 needs a function Wine lacks) and `MetaTrader5`, then `mt5setup.exe /auto` into the `~/.mt5` prefix (first `wineboot -u` with `WINEDLLOVERRIDES="mscoree,mshtml="` to skip the Mono prompt). Install the broker's own build too (Exness: `exness5setup.exe /auto`, which adds "MetaTrader 5 EXNESS" with Exness's server list); the service uses it when present. The service starts the terminal already logged in from a start-up file (`/config:`, with `[Experts] Enabled=1, AllowLiveTrading=1` to turn on Algo Trading), removes the file, then starts the bridge: the Python link answers `IPC timeout` until the terminal is logged in, so it cannot pass the login itself. Real-money MT5 trading is not set up: RBI rules do not allow Indian residents to trade forex or gold CFDs with overseas brokers, so gold stays paper and demo practice.

## Bitcoin signals (BTC/USD)

The Bitcoin pages show breakout signals the worker reads from the MT5 broker's own candles through the bridge (`candles`), around the clock, on 5-minute, 15-minute, 1-hour and 4-hour closes (`worker/desk_worker/btc.py`). No API key and no Twelve Data credits. A signal needs a candle that closes beyond the highest high or lowest low of the 20 before it, with the next timeframe up (15-minute, 1-hour, 4-hour, daily) trending the same way; on 5 and 15 minutes that trend also needs an ADX of 25. A candle of 3 ATR or more is skipped, and so is a signal inside a top US release window. The stop is 2 ATR away and the exits are gold's ladder. One signal is open per timeframe at a time. The daily "market mood" is for information and never decides a trade. The page embeds TradingView's chart (it loads in the browser from tradingview.com) and polls a live Coinbase price from TradingView's public scanner every 3 seconds while the tab is visible; both are display only.

**Past test.** `python -m desk_worker.btc_backtest --cache ~/btc-bt` replays the live rule over Binance's public archive (no key). January 2023 to November 2026, average per trade as a multiple of the risk, at a round-trip cost of 4 bps of the price ($20 at $50,000): 5-minute -0.18 (3,934 trades), 15-minute -0.07 (1,190), 1-hour +0.09 (570), 4-hour +0.06 (139). Six rules were compared on 2023-2025, including support bounces and stop-hunt reversals like gold's, which lost more on short timeframes; 2026 was then used once as a check (-0.25, -0.09, +0.06, +0.15). The 1-hour and 4-hour results are small enough to be luck. News windows are not replayed.

**Trading.** The same MT5 code as gold, demo accounts only, at 0.01 lot. The Bitcoin account page has the on/off switch and one switch per timeframe; 5-minute and 1-hour start on. Limits: one open trade per timeframe, at most 4% of the balance at the stop, 3 losses in an IST day (2 on 5-minute), spread at most 15% of the risk, and a 6% daily drop counted over gold and Bitcoin together. The paper account ($100, 0.01 BTC, the broker's spread) takes every signal and gives each a one-line lesson. After a change to `deploy/mt5/bridge.py`, restart `desk-mt5`.

## MT5 chart with orders

The Gold account and Bitcoin account pages draw the broker's candles with the desk's own orders on them: entry, stop and target lines for the picked trade, and arrows and circles for every entry and exit. `/mt5/candles` reads them from the MT5 bridge on the same machine (`src/lib/mt5-bridge.ts`; signed-in users only, the token stays on the server), 1,000 candles at first and then the last 5 every 5 seconds while the tab is visible. The chart library is TradingView's open-source lightweight-charts (Apache 2.0), which asks for its logo to stay on the chart. Trades placed by hand in the Exness app are not shown. Pinch, scroll or the buttons zoom; a quick swipe up or down still scrolls the page, and Full screen opens the same chart in the top layer. A level far from the candles in view stays off screen instead of flattening them.

The signal pages list signals whose MT5 trade is open under Ongoing trades and the rest under New signals (`splitSignals` in `src/lib/gold-mt5.ts`).

## More people, each with their own MT5

New people create an account at `/signup`, wait for the owner's yes under Settings, Users (the owner gets a push), and sign in. The first screen asks for their own MT5 **demo** account; saving it also turns on automatic gold and Bitcoin trading, which they can switch off on the account pages. They see only the gold and Bitcoin pages, without the paper account or its profit figures and lessons.

- **Sign-ups** can wait for approval (the default), be open to anyone, or be off. Emails are not verified, and at most 10 accounts can be made in 24 hours. Keep sign-ups off in Supabase itself, so this page is the only way in.
- **Adding someone by email** still works: the owner passes on the one-time link it shows (Supabase sends no email) and they choose a password at `/join`.
- **Service.** `deploy/azure/add-users-service.sh` adds `desk-users` (`python -m desk_worker.members`). The main worker still makes every signal once; this service copies signals and releases into each member's own rows, runs one MT5 and one bridge per member (`~/.mt5-users/<id>`, ports 18820 to 18899), trades with the same code as the owner's account, and sends their phone alerts. Allow about 900 MB of memory and 4 GB of disk for each person; when memory runs out the next one waits with a message.
- **Who may do what.** `src/lib/access-rules.ts` names the pages members may open. `currentUserId()` accepts only the owner; `signedInUserId()` also accepts members and is used only for a person's own MT5. Row-level security keeps everyone to their own rows.
- **Passwords.** MT5 passwords are stored encrypted (AES-256-GCM) with a key only the server has, `~/desk-config/members.key`. If that file is lost, members save their password again.
- **Wrong account.** The bridge and the trader both check the account number before each use, and refuse real accounts.
- **Removing someone** ends their access at once, deletes the saved password and stops their MT5. Open demo trades keep their stop and target at the broker.
- `DESK_DEMO_ROLE=member` shows a member's pages in demo mode.

## Calendars

The worker fetches two calendars while it is awake on weekdays, and the browser only reads them.

- **Top US releases** from FXMacroData's public USD calendar (no key), which is built from the Fed, BLS, BEA and Treasury schedules. Every 6 hours, about two months ahead. The Gold page lists the next 7 days with the window each one blocks, in IST and ET. FMP's economic calendar needs a paid plan, so it is not used.
- **Earnings dates** from FMP with `FMP_API_KEY`: one request a day (of the free plan's 250) for the next 14 days. The Scanner and Watchlist flag names that report today (red), tomorrow or later this week, and the Planner warns on the day. Empty or past Watchlist dates fill in by themselves; a future date you typed is kept. The free calendar covers mostly larger companies and does not say whether a report is before the open or after the close. Put the key in the secrets file through the setup form, like the Twelve Data key; the web app unsets it at start.

## Not done yet, and known limits

- **Passkeys.** The plan asks for passkey or TOTP; this build has TOTP (set it up in Settings). Add passkeys when Supabase Auth supports them for your project.
- **Holiday fallback.** If Alpaca's calendar cannot be read, the clock falls back to the fixed 2026–2027 list in `src/lib/market-clock.ts` (and `worker/desk_worker/scanner.py`). Extend it for 2028.
- **The Phase 2 gate is not met yet.** It needs 10 real paper trades placed through the Order desk; Review tracks it. The Phase 1 gate (every fill in the Journal within a minute) also has to be checked against your Alpaca paper account.
- **The live gate is not met, by design.** It needs 40 reviewed paper trades over at least a month with an average above 0R. Nothing in this build has been run against a live Alpaca account; the live path was tested only with the simulated broker and the database trigger on a local Postgres.
- **The second factor for going live** comes from the session's Supabase assurance level (aal2). Enrol TOTP before you need it.
- **The Phase 3 gate is not checked on a real account yet.** In demo mode the sample scans finish at 9:50, but demo scans never count. Run the worker on a weekday morning and watch Review.
- **IEX feed.** Alpaca's free IEX feed misses 5-minute bars for thin names: those charts are counted as unusable in the scan, and the replay refuses a symbol with fewer than 20 full sessions. The SIP feed (`ALPACA_FEED=sip`) needs a paid plan.
- **Earnings dates are typed by hand** on the Watchlist: no free source gives them reliably. The warning only knows what you typed.
- **The replay's history** for the daily setups places the entry each day at the plan's distance from that day's prior close; it does not re-draw a level or a flag by hand, so it measures "this kind of day, this kind of entry", not your exact chart. Daily closes come from Alpaca's split-adjusted bars on the same feed.
- **Scan names.** The universe is a fixed list of 244 liquid US stocks and ETFs; delistings and ticker changes need editing by hand.
- **Long trades only.** Short selling is not supported.
- **Realtime** covers Today and the Order desk. Other pages update when you open them.
- **The 11 skills.** Only trader-exit's `plan.json` is imported, by hand on the Planner. The other skills' files (scans, time machine, alerts) stay on your computer; the desk makes its own.
- Open questions from the plan (market-data feed, hosting region, mobile app, how long to paper trade) are still open.

Not financial advice.
