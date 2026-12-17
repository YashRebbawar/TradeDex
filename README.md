# Day Trading Desk

A private web app that runs one day trade from setup to exit and keeps an honest record of every trade. This repository holds **Phase 1 (the Journal MVP)**, **Phase 2 (planning and placing orders)** and **Phase 3 (scanner, watchlist, news and replay odds)** from the website plan.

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
- **Replay** (Planner step 3): 10,000 simulated sessions built from the symbol's own recent full 5-minute sessions (about 60, at least 20), plus the same rule replayed on each real session, shown as odds and a one-line verdict and labelled as a simulation. Seeded, so the same plan gives the same numbers. The result is saved with the plan and shown on the ticket at the Order desk
- Scanner and Review show the Phase 3 gate: the first opening-range scan of a day covers 200 names and finishes by 9:55 ET

## Try it in demo mode

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no Supabase settings the app runs on in-memory sample trades (clearly labelled), including the plan's IBIT example: entry 25.75, stop 25.57, target 26.11, 145 filled at 25.74. Orders in demo mode go to a simulated broker: limit entries fill at once at their limit, stop-limit entries stay working. Demo data resets when the server restarts.

## Set up for real

1. **Supabase**: create a project, then run `supabase/migrations/0001_schema.sql`, `0002_phase2_orders_alerts.sql` and `0003_phase3_scanner_news.sql`, in that order (SQL editor or `supabase db push`). In Auth settings turn off sign-ups, create your user, enable TOTP MFA, and set the session time-box to 12 hours.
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

   For alerts also set `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address), and for the email fallback `RESEND_API_KEY` and `ALERT_EMAIL_FROM`. Each minute, after the sync, the worker checks open alert rules against Alpaca snapshots. It marks an alert as fired before sending it, so one alert never rings twice. The worker never places, changes or cancels an order.

## How trades are built

The worker reads Alpaca FILL activities, stores them in `fills` (idempotent on the broker's fill id) and rebuilds the last seven days of trades. A trade is one round trip from flat to flat for a symbol. Its stop and target come from a saved plan for that symbol and day, or else from the entry's bracket-order legs. Without a stop it gets no result in R and is flagged **No stop set**.

Rule breaks recorded per trade: no stop, risk at the stop over the max loss per trade, entry outside the entry window, over the trades-per-day limit, exit more than 0.1R beyond the stop, held past flat-by, held overnight.

## Safety rules already enforced

- **No order without a yes.** A ticket reaches Alpaca only from the Approve button on that one ticket. There is no batch approval, and nothing in the worker or any background job can send an order. On Approve the server checks, in order: the ticket is still waiting, it is for today, its fingerprint matches what you saw, fewer than 5 sends in the last minute, and a fresh risk check passes. It then claims the ticket in one conditional update, writes the audit row, and sends the order with the ticket's id as Alpaca's `client_order_id`, so a retry cannot place it twice.
- **The database backs this up.** Browsers can read orders but not write them. An order cannot leave "waiting" without an approver and time recorded, there can be only one working entry per symbol, and every status change writes an audit row.
- **Stop and target before entry.** Every entry is a bracket order with its stop and target attached; the risk check refuses a ticket without both, or with reward:risk under your minimum.
- **Limits block entries, never exits.** Close position checks only that the position exists and the quantity is not larger. It still needs its own Approve.
- **No single-leg cancel.** Cancelling one leg of an Alpaca bracket cancels the whole group, which would leave the position without its stop. The desk offers only Cancel entry (before it fills) and Close position.
- **Paper only.** The live switch is disabled in the app, the database trigger refuses it until 40+ closed paper trades average above 0R, and the worker will not run on live keys.
- **Keys never reach the browser.** Alpaca keys live only in server environment variables. The worker's Alpaca client can only make GET requests.
- **Numbers come from fills.** Signed-in users can edit a trade's notes, mood and screenshot only. Fills and broker accounts are read-only from the browser.
- **Audit log.** Every settings change and paper/live switch writes an audit row that cannot be edited or deleted.

## Tests

```bash
npm test                                         # R math, market clock, review stats, plan math, sizing, risk check, replay, scanner helpers
cd worker && pip install -r requirements-dev.txt && python -m pytest   # trade builder, Alpaca mapping, alert rules, scans, news
```

## Not done yet, and known limits

- **Passkeys.** The plan asks for passkey or TOTP; this build has TOTP. Add passkeys when Supabase Auth supports them for your project.
- **Holiday list.** NYSE holidays and early closes for 2026–2027 are a fixed list in `src/lib/market-clock.ts`. Check them against the NYSE calendar each year.
- **The Phase 2 gate is not met yet.** It needs 10 real paper trades placed through the Order desk; Review tracks it. The Phase 1 gate (every fill in the Journal within a minute) also has to be checked against your Alpaca paper account.
- **The Phase 3 gate is not checked on a real account yet.** In demo mode the sample scans finish at 9:50, but demo scans never count. Run the worker on a weekday morning and watch Review.
- **IEX feed.** Alpaca's free IEX feed misses 5-minute bars for thin names: those charts are counted as unusable in the scan, and the replay refuses a symbol with fewer than 20 full sessions. The SIP feed (`ALPACA_FEED=sip`) needs a paid plan.
- **Earnings dates are typed by hand** on the Watchlist: no free source gives them reliably. The warning only knows what you typed.
- **The replay's history line** knows the opening-range breakout only. Other setups get the simulated odds without it.
- **Scan names.** The universe is a fixed list of 244 liquid US stocks and ETFs; delistings and ticker changes need editing by hand.
- **Long trades only.** Short selling is not supported.
- **Realtime.** Today refreshes on navigation; Supabase Realtime pushes are not wired in yet.
- **The 11 skills.** The worker does not yet import the existing Python skill scripts. Plans saved by them should be written to the `plans` table so trades pick up their setup.
- Open questions from the plan (market-data feed, hosting region, mobile app, how long to paper trade) are still open.

Not financial advice.
