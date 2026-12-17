# Day Trading Desk

A private web app that runs one day trade from setup to exit and keeps an honest record of every trade. This repository holds **Phase 1, the Journal MVP**, from the website plan:

- Supabase schema for all ten tables, plus an audit log, with row-level security on every table
- Sign-in with email and password, with a TOTP second factor enforced once enrolled
- **Settings** with budget and limits (validated on the server; live trading locked)
- A **worker** that syncs Alpaca fills every minute and turns them into trades, measured in R
- **Today**: market clock in New York time and IST, open positions between stop and target, limits used, flat-by countdown, closed trades
- **Journal**: every trade with plan vs. actual, slippage, rule breaks, notes and mood, filters, CSV export
- **Review**: win rate and average R per setup, equity curve and drawdown in R, rule breaks, progress to the live gate

Planner, Order desk and Alerts are Phase 2; Scanner and Watchlist are Phase 3. They appear in the navigation, marked with their phase, but are not built yet. **Nothing in this repository can place an order.**

## Try it in demo mode

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no Supabase settings the app runs on in-memory sample trades (clearly labelled), including the plan's IBIT example: entry 25.75, stop 25.57, target 26.11, 145 filled at 25.74.

## Set up for real

1. **Supabase**: create a project, then run `supabase/migrations/0001_schema.sql` (SQL editor or `supabase db push`). In Auth settings turn off sign-ups, create your user, enable TOTP MFA, and set the session time-box to 12 hours.
2. **Web app**: copy `.env.example` to `.env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `ALLOWED_EMAIL`. Deploy to Vercel with the same variables. Sign in, open Settings, and save once (the worker needs that row).
3. **Worker**: on Railway, Fly.io or any small server:

   ```bash
   cd worker
   pip install -r requirements.txt
   python -m desk_worker.main
   ```

   Set `DATABASE_URL` (the Supabase direct connection string), `DESK_USER_ID` (your user's id from Supabase Auth), and your Alpaca **paper** keys as `ALPACA_KEY_ID` / `ALPACA_SECRET_KEY`. The loop syncs each minute from 04:00 to 20:30 New York time on weekdays; `--once` runs a single sync for a cron job. The worker refuses to start with `ALPACA_PAPER=false`.

## How trades are built

The worker reads Alpaca FILL activities, stores them in `fills` (idempotent on the broker's fill id) and rebuilds the last seven days of trades. A trade is one round trip from flat to flat for a symbol. Its stop and target come from a saved plan for that symbol and day, or else from the entry's bracket-order legs. Without a stop it gets no result in R and is flagged **No stop set**.

Rule breaks recorded per trade: no stop, risk at the stop over the max loss per trade, entry outside the entry window, over the trades-per-day limit, exit more than 0.1R beyond the stop, held past flat-by, held overnight.

## Safety rules already enforced

- **Paper only.** The live switch is disabled in the app, the database trigger refuses it until 40+ closed paper trades average above 0R, and the worker will not run on live keys.
- **Keys never reach the browser.** Alpaca keys live only in the worker's environment. The worker's Alpaca client can only make GET requests.
- **Numbers come from fills.** Signed-in users can edit a trade's notes, mood and screenshot only. Fills and broker accounts are read-only from the browser.
- **Audit log.** Every settings change and paper/live switch writes an audit row that cannot be edited or deleted.

## Tests

```bash
npm test                                         # R math, market clock, review stats, CSV
cd worker && pip install -r requirements-dev.txt && python -m pytest   # trade builder, Alpaca mapping
```

## Not done yet, and known limits

- **Passkeys.** The plan asks for passkey or TOTP; this build has TOTP. Add passkeys when Supabase Auth supports them for your project.
- **Holiday list.** NYSE holidays and early closes for 2026–2027 are a fixed list in `src/lib/market-clock.ts`. Check them against the NYSE calendar each year.
- **Realtime.** Today refreshes on navigation; Supabase Realtime pushes are not wired in yet.
- **The 11 skills.** The worker does not yet import the existing Python skill scripts. Plans saved by them should be written to the `plans` table so trades pick up their setup.
- Open questions from the plan (market-data feed, hosting region, mobile app, how long to paper trade) are still open.

Not financial advice.
