"""Worker: every minute, sync Alpaca fills into trades and ring alerts that are due;
scan for setups and read the news on schedule.

    python -m desk_worker.main          # loop, each minute from 04:00 to 20:30 New York time
    python -m desk_worker.main --once   # one sync, for a cron job
    python -m desk_worker.main --scan daily|orb   # one scan now, then exit
    python -m desk_worker.main --report [MONDAY]  # email a weekly report now, then exit

The loop also emails the weekly report once a week, from Saturday 08:00 IST.
On a Sprite (DESK_KEEP_AWAKE=1) it holds the machine awake while there is work; see deploy/sprite.

Environment: DATABASE_URL, DESK_USER_ID, ALPACA_KEY_ID, ALPACA_SECRET_KEY,
optional ALPACA_PAPER (default "true"; "false" is refused) and ALPACA_FEED (default "iex").
Live fills: optional ALPACA_LIVE_KEY_ID and ALPACA_LIVE_SECRET_KEY, read like the paper keys.
Weekly report: the Settings notify email, RESEND_API_KEY and ALERT_EMAIL_FROM; optional APP_URL for a link.
Alerts: VAPID_PRIVATE_KEY and VAPID_SUBJECT for web push; RESEND_API_KEY and ALERT_EMAIL_FROM for email.
Scanner: optional SCAN_UNIVERSE (a CSV of symbol,name,sector; default data/universe.csv).
News: SEC_USER_AGENT (or Settings) with a contact email, for SEC filings.
Gold signals: optional TWELVE_DATA_API_KEY; without it the gold job is off.
Bitcoin signals: from the MT5 demo account's own candles, around the clock, once MT5 is connected; no key.
Calendars: top US releases from FXMacroData (no key) every 6 hours, for the gold release gate; earnings
dates from FMP once a day with optional FMP_API_KEY, for the Scanner, Watchlist and Planner flags.

The worker never places, changes or cancels an order.
"""

from __future__ import annotations

import argparse
import logging
import os
import shutil
import subprocess
import sys
import time as clock
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from . import btc as btcmod
from . import events as eventsmod
from . import gold as goldmod
from . import news as newsmod
from . import mt5 as mt5mod
from . import paper as papermod
from . import replay as replaymod
from . import report
from . import scanner
from . import watchdog
from .backup import write_backup
from .alerts import Alert, Quote, due
from .alpaca import Alpaca
from .db import DeskDB
from .notify import Notifier
from .trade_builder import NY, build_trades, ny_date

log = logging.getLogger("desk_worker")

# Pre-market through after-hours, when fills can happen.
ACTIVE_FROM = time(4, 0)
ACTIVE_TO = time(20, 30)
# Re-read a little before the last sync so fills that land late are not missed; inserts are idempotent.
OVERLAP = timedelta(minutes=10)


def sync_once(db: DeskDB, brokers: Alpaca | list[Alpaca], now: datetime) -> dict:
    """Reads fills from each account (paper, and live when its keys are set) and rebuilds trades.

    Trades are grouped by account and symbol, so a paper and a live position in one name never mix.
    """
    brokers = brokers if isinstance(brokers, list) else [brokers]
    limits = db.limits()
    since = db.last_sync()
    activities = 0
    added = 0
    for b in brokers:
        acts = b.fill_activities(since - OVERLAP if since else now - timedelta(days=30))
        activities += len(acts)
        added += db.save_fills([b.to_fill(a) for a in acts])

    fills = db.recent_fills(days=7)
    plans = db.plans_since(ny_date(now - timedelta(days=7)))
    by_account = {b.paper: b for b in brokers}
    implied = {}
    for f in fills:
        b = by_account.get(f.paper)
        if f.leg == "entry" and b is not None and f.broker_order_id not in implied:
            implied[f.broker_order_id] = b.implied_plan(f.broker_order_id)
    implied = {k: v for k, v in implied.items() if v is not None}
    trades = build_trades(fills, plans, limits, implied=implied, now=now, approved_entries=db.approved_entry_ids())
    db.save_trades(trades)

    db.mark_prices(brokers[0].latest_prices(db.open_trade_symbols()))
    db.record_sync(now)
    db.commit()
    return {"activities": activities, "new_fills": added, "trades": len(trades)}


def check_alerts(db: DeskDB, broker: Alpaca, notifier: Notifier, now: datetime) -> int:
    """Rings each due alert once: claim it, then push (or email when push is missing or fails)."""
    rules = [Alert(**{**r, "time": r["time"]}) for r in db.open_alerts()]
    if not rules:
        return 0
    symbols = [r.symbol for r in rules if r.symbol and r.type not in ("time", "flat-by", "opening-bell")]
    quotes = {s: Quote(p, prev) for s, (p, prev) in broker.snapshots(symbols).items()}
    subs = db.push_subscriptions()
    email_to = db.notify_email()
    rung = 0
    for alert, message in due(rules, quotes, now):
        if not db.mark_fired(alert.id, now, None):
            continue
        db.commit()  # claimed before sending: a crash after this never rings twice
        url = "/orders" if alert.type in ("stop", "flat-by") else "/"
        sent, gone = (0, [])
        if alert.channel == "push":
            sent, gone = notifier.push(subs, "Day Trading Desk", message, tag=alert.id, url=url)
            db.drop_push(gone)
        if sent == 0 and not notifier.email(email_to, f"Alert: {alert.note or message}", message):
            db.conn.execute("update alerts set error = %s where id = %s", ("Not delivered: no push subscription or email set up", alert.id))
        db.commit()
        rung += 1
    return rung


NEWS_EVERY = timedelta(minutes=15)
NEWS_FROM = time(7, 0)
NEWS_TO = time(16, 30)


def scan_names(db: DeskDB) -> dict[str, scanner.Name]:
    names = scanner.load_universe(os.environ.get("SCAN_UNIVERSE") or None)
    for s in db.watchlist():
        names.setdefault(s, scanner.Name(s, s, "Watchlist"))
    return names


def run_daily_scan(db: DeskDB, broker: Alpaca, now: datetime) -> dict:
    started = datetime.now(timezone.utc)
    names = scan_names(db)
    raw = broker.bars(list(names), "1Day", now - timedelta(days=75), adjustment="split")
    data = {s: scanner.bars_from_alpaca(b) for s, b in raw.items()}
    hits, counts = scanner.scan_daily(data, names, now)
    db.save_scan("daily", now.astimezone(NY).date(), now, started, datetime.now(timezone.utc), counts, hits, scanner.NOTE)
    db.commit()
    return counts


def run_orb_scan(db: DeskDB, broker: Alpaca, cutoff: datetime) -> dict:
    started = datetime.now(timezone.utc)
    day = cutoff.astimezone(NY).date()
    names = scan_names(db)
    raw = broker.bars(list(names), "5Min", scanner.slot(day, 0), cutoff)
    data = {s: scanner.bars_from_alpaca(b) for s, b in raw.items()}
    hits, counts = scanner.scan_orb(data, names, day, cutoff)
    db.save_scan("orb", day, cutoff, started, datetime.now(timezone.utc), counts, hits, scanner.NOTE)
    db.commit()
    return counts


def run_scans(db: DeskDB, broker: Alpaca, now: datetime) -> None:
    """The opening-range scan first: it has a deadline (200 names by 9:55 ET)."""
    cutoff = scanner.orb_due(now, db.last_orb_cutoff(now.astimezone(NY).date()), db.limits().entry_window_end)
    if cutoff is not None:
        log.info("orb scan %s %s", cutoff.astimezone(NY).strftime("%H:%M"), run_orb_scan(db, broker, cutoff))
    if scanner.daily_due(now, db.last_daily_scan()):
        log.info("daily scan %s", run_daily_scan(db, broker, now))


def news_due(now: datetime, last: datetime | None) -> bool:
    ny = now.astimezone(NY)
    return ny.weekday() < 5 and NEWS_FROM <= ny.time() <= NEWS_TO and (last is None or now - last >= NEWS_EVERY)


def check_news(db: DeskDB, broker: Alpaca, sec: dict, now: datetime) -> int:
    """Headlines and 8-Ks for the names that matter today. Returns how many new items were saved."""
    today = now.astimezone(NY).date().isoformat()
    symbols = db.news_symbols(today)
    if not symbols:
        db.save_news([], now)
        db.commit()
        return 0
    universe = scanner.load_universe(os.environ.get("SCAN_UNIVERSE") or None)
    watch = {s: (universe[s].name if s in universe else "") for s in symbols}
    last = db.last_news_check()
    items = newsmod.from_alpaca(broker.news(symbols, (last - timedelta(hours=1)) if last else now - timedelta(hours=48)), watch)
    ua = newsmod.sec_user_agent(os.environ.get("SEC_USER_AGENT"), db.sec_user_agent())
    if ua:
        client = sec.get(ua) or sec.setdefault(ua, newsmod.Sec(ua))
        try:
            ciks = client.ciks(today)
            for s in symbols:
                if s in ciks:
                    items += [f for f in client.filings(ciks[s], s) if f["time"] and now - f["time"] <= timedelta(days=7)]
        except Exception:  # headlines still count when EDGAR is down
            log.exception("SEC filings failed")
    n = db.save_news(newsmod.dedupe(newsmod.tag(items, watch)), now)
    db.commit()
    return n


IST = ZoneInfo("Asia/Kolkata")


class GoldJob:
    """Keeps the latest candles between requests, so a 15-minute request is needed only every 15 minutes."""

    def __init__(self, key: str):
        self.api = goldmod.TwelveData(key)
        self.c5: list[goldmod.Candle] = []
        self.c15: list[goldmod.Candle] = []
        self.last5: datetime | None = None
        self.last15: datetime | None = None
        self.last1h: datetime | None = None
        self.waited: datetime | None = None  # the 5-minute close whose candle was not out yet at the first read
        self.frames: dict = {}
        self.contexts: dict = {}


# One 15-minute request costs 1 credit at any size, and 700 candles also make the hourly and 4-hour candles
# for the 1-hour signals, so the extra timeframes cost no extra credits.
C15_COUNT = 700


def gold_hours_left(now: datetime) -> float:
    """Hours until the credit reset in which the gold job will run (worker active and gold open)."""
    end, t, steps = goldmod.next_reset(now), now, 0
    while t < end:
        steps += active(t) and goldmod.gold_open(t)
        t += timedelta(minutes=5)
    return steps / 12


class CalendarJob:
    """Top US releases every 6 hours (free, no key) and earnings dates once a New York day (one FMP request)."""

    def __init__(self, fmp_key: str | None):
        self.fmp_key = fmp_key
        self.macro: eventsmod.Macro | None = None
        self.macro_tried: datetime | None = None
        self.earnings_day: date | None = None
        self.earnings_tried: datetime | None = None


RETRY = timedelta(minutes=30)


def run_calendars(db: DeskDB, job: CalendarJob, now: datetime) -> None:
    if (job.macro is None or now - job.macro.fetched_at >= eventsmod.MACRO_EVERY) and \
            (job.macro_tried is None or now - job.macro_tried >= RETRY):
        job.macro_tried = now
        try:
            job.macro = eventsmod.fetch_macro(now)
            db.save_macro(job.macro.events, now)
            db.set_feed("macro", now, True, len(job.macro.events))
            log.info("release calendar: %d top-tier US events", len(job.macro.events))
        except Exception as e:  # keep the last calendar; gold falls back to the fixed window once it is stale
            db.rollback()
            db.set_feed("macro", now, False, error=f"{type(e).__name__}: {e}"[:300])
            log.warning("release calendar failed: %s", e)
        db.commit()
    today = now.astimezone(NY).date()
    if job.fmp_key and job.earnings_day != today and (job.earnings_tried is None or now - job.earnings_tried >= RETRY):
        job.earnings_tried = now
        end = today + timedelta(days=eventsmod.EARNINGS_DAYS)
        try:
            rows = eventsmod.fetch_earnings(job.fmp_key, today, end)
            filled = db.save_earnings(rows, today, end, now)
            db.set_feed("earnings", now, True, len(rows))
            job.earnings_day = today
            log.info("earnings calendar: %d dates, %d watchlist dates filled", len(rows), filled)
        except Exception as e:
            db.rollback()
            db.set_feed("earnings", now, False, error=f"{type(e).__name__}: {e}"[:300])
            log.warning("earnings calendar failed: %s", e)
        db.commit()


def run_gold(db: DeskDB, job: GoldJob, notifier: Notifier, now: datetime, macro: eventsmod.Macro | None = None) -> str | None:
    """Fetches the candles that are due within the credit budget, reads them, saves the state and any new
    signal (pushed to the phone once), and settles open signals. Returns the state, or None when nothing was due."""
    c = db.gold_credits(now.astimezone(timezone.utc).date(), goldmod.DEFAULT_CAP)
    credits = goldmod.Credits(c["day"], c["used"], c["cap"], c["exhausted_until"])
    credits.roll(now)
    step = goldmod.pace(credits, now, gold_hours_left(now))
    want5 = goldmod.due(now, job.last5, 5) and step > 0
    want15 = goldmod.due(now, job.last15, 15) and step > 0
    if step == 2:  # half pace: 5-minute candles every 10 minutes, 15-minute every 30
        want5 = want5 and goldmod.floor_to(now, 5).minute % 10 == 0
        want15 = want15 and goldmod.floor_to(now, 15).minute % 30 == 0
    need = int(want5) + int(want15 or not job.c15)
    if step > 0 and not want5:
        return None  # between candle closes: nothing to do, nothing to write
    if step == 0 or credits.left() < need:
        why = "Twelve Data says the day's credits are used up" if credits.exhausted_until else "The daily credit cap on the Gold page is reached"
        db.save_gold_state(now, credits, None, f"{why}: paused until 00:00 UTC", 0)
        db.commit()
        return None
    error = None
    fresh15 = False
    try:
        if want15 or not job.c15:
            credits.used += 1
            job.c15, job.last15 = job.api.candles("15min", C15_COUNT, now), now
            fresh15 = True
        credits.used += 1
        job.c5, job.last5 = job.api.candles("5min", 60, now), now
    except goldmod.GoldApiError as e:
        error = str(e)
        if e.out_of_credits:
            credits.exhausted_until = goldmod.next_reset(now)
    except Exception as e:  # network trouble: try again at the next close
        error = f"{type(e).__name__}: {e}"[:300]
    close = goldmod.floor_to(now, 5)
    late = not error and job.waited != close and not (
        goldmod.is_current(job.c5, 5, now) and (not fresh15 or goldmod.is_current(job.c15, 15, now)))
    if error or late:  # read again on the next pass, the 15-minute candles too, or their signal would be lost
        job.last5 = None
        if fresh15:
            job.last15 = None
        if late:  # only once per close: in a thin market the candle may never come
            job.waited = close
        db.save_gold_state(now, credits, None, error, step)
        db.commit()
        return None
    win = goldmod.windows(db.gold_windows())
    rules = db.gold_rules()
    reading = goldmod.read(now, job.c5, job.c15[-40:], macro)
    new = [_keep(job, reading, win, "5min", now, rules)]
    if fresh15:
        new += _higher_frames(job, win, now, macro, rules)
    db.save_gold_state(now, credits, reading, None, step)
    db.save_gold_frames(job.frames)
    for s in db.open_gold_signals():
        tf = s.get("timeframe") or "5min"
        if tf == "5min":
            res = goldmod.outcome(s, job.c5, now)
        elif fresh15:  # 15-minute and 1-hour signals settle on the 15-minute candles
            res = goldmod.outcome(s, job.c15, now, timedelta(minutes=15))
        else:
            continue
        if res:
            db.set_gold_outcome(s["id"], *res)
            _close_paper(db, s, res, job.c5 if tf == "5min" else job.c15, timedelta(minutes=5 if tf == "5min" else 15))
    saved = [(sig, db.save_gold_signal(sig)) for sig in new if sig]
    for sig, new_id in saved:
        if new_id:
            _open_paper(db, new_id, sig, job.contexts.get(sig["timeframe"]) or {}, now, macro)
    db.commit()
    for sig, new_id in saved:
        if not new_id:
            continue
        f = goldmod.FRAMES[sig["timeframe"]]
        text = (f"{sig['side'].upper()} gold {sig['entry']:.2f}, stop {sig['stop']:.2f}, "
                f"targets {sig['tp1']:.2f} / {sig['tp2']:.2f} / {sig['tp3']:.2f} (40/30/30%) "
                f"({f.label} {sig['setup']}, {sig['confidence']} confidence). Not advice: check the calendar.")
        _, gone = notifier.push(db.push_subscriptions(), f"Gold signal, {f.label}", text, tag=f"gold-{new_id}", url="/gold")
        db.drop_push(gone)
        db.commit()
    return reading.state


def gold_pass(db: DeskDB, gold: GoldJob, notifier: Notifier, bridge, now: datetime, macro: eventsmod.Macro | None) -> None:
    """Reads a candle as soon as it has settled, about 20 seconds after its close, and places a new signal at once."""
    try:
        state = run_gold(db, gold, notifier, now, macro)
    except Exception:
        db.rollback()
        log.exception("gold failed")
        return
    if state is not None and bridge is not None:
        try:
            log.info(mt5mod.run(db, bridge, now))
        except Exception:
            db.rollback()
            log.exception("mt5 failed")
    db.commit()


def btc_pass(db: DeskDB, job: btcmod.Job, notifier: Notifier, bridge, now: datetime, macro: eventsmod.Macro | None) -> None:
    """Reads Bitcoin when a candle has closed, then follows and enters its MT5 demo trades."""
    new: list[dict] = []
    try:
        new = btcmod.run(db, job, bridge, now, macro)
    except Exception as e:
        db.rollback()
        log.exception("btc failed")
        try:
            db.save_btc_state(now, None, f"{type(e).__name__}: {e}"[:300])
            db.commit()
        except Exception:
            db.rollback()
    try:
        log.info(mt5mod.run(db.btc(), bridge, now, btcmod.MARKET))
    except Exception:
        db.rollback()
        log.exception("mt5 btc failed")
    for s in new:  # after the order, so an alert never delays it
        f = btcmod.FRAMES[s["timeframe"]]
        text = (f"{s['side'].upper()} Bitcoin {s['entry']:,.0f}, stop {s['stop']:,.0f}, targets {s['tp1']:,.0f} / {s['tp2']:,.0f} / "
                f"{s['tp3']:,.0f} (40/30/30%). Not advice.")
        try:
            _, gone = notifier.push(db.push_subscriptions(), f"Bitcoin signal, {f.label}", text, tag=f"btc-{s['id']}", url="/btc")
            db.drop_push(gone)
            db.commit()
        except Exception:
            db.rollback()
            log.exception("btc alert failed")


def _open_paper(db: DeskDB, signal_id, sig: dict, ctx: dict, now: datetime, macro: eventsmod.Macro | None) -> None:
    """A paper trade on the simulated Exness Standard account for each saved signal, on every timeframe;
    none when the balance cannot cover the loss at the stop."""
    near = False
    if macro:
        near = any(w[0] - timedelta(minutes=30) <= now <= w[1] for w in (e.window() for e in macro.events) if w)
    t = papermod.open_trade(sig, db.paper_balance(papermod.START), ctx, now, near)
    if t:
        db.open_paper(signal_id, t)
    else:
        log.info("paper account cannot cover the stop on %s: no paper trade", sig["setup"])


def _close_paper(db: DeskDB, sig: dict, res: tuple, candles: list, step: timedelta) -> None:
    t = db.paper_for(sig["id"])
    if not t:
        return
    db.close_paper(t["id"], papermod.close_trade(t, sig, res[0], res[1], res[2], candles, step))
    db.save_learning({"at": datetime.now(timezone.utc).isoformat(), "groups": papermod.scores(db.closed_paper())})


def _higher_frames(job: GoldJob, win: dict, now: datetime, macro: eventsmod.Macro | None, rules: dict | None = None) -> list[dict | None]:
    """Reads the 15-minute frame at each 15-minute close and the 1-hour frame at each hour close."""
    out = []
    fresh = now - timedelta(minutes=15)
    if job.c15 and job.c15[-1].at + timedelta(minutes=15) > fresh:
        h1 = goldmod.aggregate(job.c15, 60, now)
        out.append(_keep(job, goldmod.read(now, job.c15[-goldmod.FRAME_CANDLES:], h1[-40:], macro, goldmod.FRAMES["15min"]),
                         win, "15min", now, rules))
        if h1 and h1[-1].at + timedelta(hours=1) > fresh and job.last1h != h1[-1].at:
            job.last1h = h1[-1].at
            h4 = goldmod.aggregate(job.c15, 240, now)
            out.append(_keep(job, goldmod.read(now, h1[-goldmod.FRAME_CANDLES:], h4[-40:], macro, goldmod.FRAMES["1h"]),
                             win, "1h", now, rules))
    return out


def _keep(job: GoldJob, reading: goldmod.Reading, win: dict, tf: str, now: datetime, rules: dict | None = None) -> dict | None:
    """Records the frame's reading for the page; returns its signal only inside the user's hours for that frame."""
    w = win[tf]
    sig, note = reading.signal, ""
    ctx = papermod.context(sig, reading, now) if sig else {}
    why = papermod.blocked(rules, sig, ctx, now) if sig else None
    if sig and why:
        note = f" Signal held back by a learned rule: {why}."
        sig = reading.signal = None
        reading.state, reading.reason = "watching", reading.reason + note
        note = ""
    elif sig and not goldmod.in_window(now, w):
        note = " Signal held back: this timeframe is off." if not w.get("on") else \
            f" Signal held back: outside your hours ({goldmod.window_text(w)})."
        sig = reading.signal = None
        reading.state, reading.reason = "watching", reading.reason + note
        note = ""
    if sig:
        job.contexts[tf] = ctx
    job.frames[tf] = {"at": now.isoformat(), "state": reading.state, "reason": reading.reason + note,
                      "price": reading.price, "trend": reading.trend15, "support": reading.support,
                      "resistance": reading.resistance, "atr": reading.indicators.get("atr5")}
    return sig


def send_weekly_report(db: DeskDB, notifier: Notifier, now: datetime, monday: str, app_url: str = "") -> bool:
    """Emails the report for the week starting `monday`. Returns whether an email went out.

    The week is recorded as done either way: the report is always on the Review page, and an
    unconfigured email must not make the worker retry every minute all weekend.
    """
    trades = db.review_trades()
    replays = db.plan_replays(sorted({t["planId"] for t in trades if t["planId"]}))
    subject, body = report.email_text(report.weekly_report(trades, replays, monday, now), app_url)
    sent = notifier.email(db.notify_email(), subject, body)
    db.record_weekly_report(date.fromisoformat(monday))
    db.commit()
    return sent


def check_weekly_report(db: DeskDB, notifier: Notifier, now: datetime, app_url: str = "") -> str | None:
    monday = report.report_due(now, db.last_weekly_report(), IST)
    if monday is None:
        return None
    sent = send_weekly_report(db, notifier, now, monday, app_url)
    log.info("weekly report %s: %s", monday, "emailed" if sent else "not emailed (no notify email or RESEND_API_KEY); it is on the Review page")
    return monday


def keep_awake(minutes: int = 3) -> None:
    """On a Sprite, hold the machine awake a little longer; it sleeps 30 s after the last hold ends.

    Only when DESK_KEEP_AWAKE=1 (set by deploy/sprite/run-worker.sh). Renewed each minute while there is work.
    """
    if os.environ.get("DESK_KEEP_AWAKE") != "1" or not shutil.which("sprite-env"):
        return
    try:
        subprocess.run(["sprite-env", "keep-awake", "--for", f"{minutes}m"], check=True, timeout=15, capture_output=True)
    except Exception:  # a missed renewal only risks a short nap; the next sync re-reads with overlap
        log.warning("keep-awake renewal failed")


CALENDAR_EVERY = timedelta(hours=12)


def sessions_from_calendar(rows: list[dict]) -> list[tuple[date, datetime, datetime]]:
    """Alpaca calendar rows as (date, open, close) instants, oldest first."""
    out = []
    for r in rows:
        d = date.fromisoformat(r["date"])
        out.append((d, datetime.combine(d, time.fromisoformat(r["open"]), NY), datetime.combine(d, time.fromisoformat(r["close"]), NY)))
    return sorted(out)


def refresh_calendar(broker: Alpaca, now: datetime, db: DeskDB | None = None) -> None:
    """Holidays and early closes from Alpaca, so scans follow the real exchange calendar, and the sessions
    for the database's watchdog. If Alpaca cannot be read, the scanner keeps its fixed lists."""
    today = now.astimezone(NY).date()
    start, end = today - timedelta(days=10), today + timedelta(days=400)
    try:
        rows = broker.calendar(start, end)
        cal = scanner.use_calendar(rows, start, end)
        log.info("market calendar to %s", cal.end if cal else "none (fixed lists)")
        if db is not None:
            db.save_sessions(sessions_from_calendar(rows))
            db.commit()
    except Exception as e:
        if db is not None:
            db.rollback()
        log.warning("market calendar not read, using the fixed lists: %s", e)


WATCHED = {"sync_failing", "position_mismatch", "open_after_flat_by"}
BACKUP_FROM = time(17, 0)  # New York, after the close


def notify_incident(db: DeskDB, notifier: Notifier, inc: watchdog.Incident) -> tuple[bool, str | None]:
    """Push first; email too when the incident is critical or no push got through."""
    subs = db.push_subscriptions()
    sent, gone = notifier.push(subs, "Desk watchdog", inc.message, tag=f"watchdog-{inc.kind}", url="/settings#health")
    db.drop_push(gone)
    emailed = False
    if sent == 0 or inc.severity == "critical":
        emailed = notifier.email(db.notify_email(), f"Desk watchdog: {inc.message[:80]}", inc.message)
    if sent or emailed:
        return True, None
    return False, "Not delivered: turn on push in Alerts, or set a notify email and RESEND_API_KEY"


def run_watchdog(db: DeskDB, brokers: list[Alpaca], notifier: Notifier, now: datetime, tracker: watchdog.MismatchTracker) -> list[str]:
    """Checks what the worker can see, opens new incidents (one message each) and closes the ones that cleared."""
    ny = now.astimezone(NY)
    last_sync, last_error = db.sync_status()
    found = [i for i in [watchdog.sync_failing(now, last_sync, last_error)] if i]
    watched = {"sync_failing"}
    try:
        held: dict = {}
        for b in brokers:
            held.update(b.positions())
    except Exception as e:  # the broker is down: say nothing about positions this minute
        log.warning("watchdog: positions not read: %s", e)
    else:
        watched.add("open_after_flat_by")
        if scanner.trading_day(ny.date()):
            late = watchdog.open_after_flat_by(ny, db.limits().flat_by, scanner.session_close(ny.date()), held)
            found += [late] if late else []
        if not last_error:  # a stale desk would only show a false gap
            watched.add("position_mismatch")
            gap = tracker.check(now, watchdog.position_gaps(db.desk_positions(), held))
            found += [gap] if gap else []
    new, cleared = watchdog.plan(found, db.open_incident_kinds(), watched)
    db.resolve_incidents(cleared)
    db.commit()
    for inc in new:
        iid = db.open_incident(inc.kind, inc.severity, inc.message, inc.detail)
        db.commit()  # recorded before sending: a crash after this never sends twice
        if iid:
            ok, err = notify_incident(db, notifier, inc)
            db.incident_notified(iid, ok, err)
            db.commit()
            log.warning("watchdog: %s", inc.message)
    return [i.kind for i in new]


def backup_due(now: datetime, last: date | None) -> bool:
    ny = now.astimezone(NY)
    return ny.weekday() < 5 and ny.time() >= BACKUP_FROM and last != ny.date()


def run_backup(db: DeskDB, now: datetime, folder: str) -> int:
    day = now.astimezone(NY).date()
    path, size = write_backup(db.backup_rows(), folder, day)
    db.record_backup(day, size)
    db.commit()
    log.info("backup %s (%d bytes)", path.name, size)
    return size


def active(now: datetime) -> bool:
    ny = now.astimezone(NY)
    return ny.weekday() < 5 and ACTIVE_FROM <= ny.time() <= ACTIVE_TO


AWAKE_BEFORE = timedelta(minutes=90)


def stay_awake(now: datetime) -> bool:
    """Active, or about to be: the wake-up automation runs at 07:55 UTC, which is 02:55 New York in winter
    and 03:55 in summer, so the worker holds the Sprite from then until the active window opens."""
    return active(now) or active(now + AWAKE_BEFORE)


def mt5_bridge(env) -> mt5mod.Bridge | None:
    path = env.get("MT5_BRIDGE_TOKEN_FILE")
    if not (path and os.path.exists(path)):
        return None
    with open(path, encoding="utf-8") as f:
        return mt5mod.Bridge(env.get("MT5_BRIDGE_URL", "http://127.0.0.1:18812"), f.read().strip())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true", help="sync once and exit")
    ap.add_argument("--scan", choices=("daily", "orb"), help="run one scan now and exit")
    ap.add_argument("--report", metavar="MONDAY", nargs="?", const="last",
                    help="email the weekly report now (for the week starting MONDAY, default the last full week) and exit")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    env = os.environ
    if env.get("ALPACA_PAPER", "true").lower() == "false":
        log.error("ALPACA_KEY_ID must be paper keys. Live keys go in ALPACA_LIVE_KEY_ID and ALPACA_LIVE_SECRET_KEY.")
        return 2
    feed = env.get("ALPACA_FEED", "iex")
    broker = Alpaca(env["ALPACA_KEY_ID"], env["ALPACA_SECRET_KEY"], paper=True, feed=feed)
    brokers = [broker]
    if env.get("ALPACA_LIVE_KEY_ID") and env.get("ALPACA_LIVE_SECRET_KEY"):
        # Read-only like the paper client: fills from the live account, once the app has unlocked it.
        brokers.append(Alpaca(env["ALPACA_LIVE_KEY_ID"], env["ALPACA_LIVE_SECRET_KEY"], paper=False, feed=feed))
    app_url = env.get("APP_URL", "")
    db = DeskDB(env["DATABASE_URL"], env["DESK_USER_ID"])
    notifier = Notifier(env.get("VAPID_PRIVATE_KEY"), env.get("VAPID_SUBJECT"), env.get("RESEND_API_KEY"), env.get("ALERT_EMAIL_FROM"))

    sec: dict = {}
    gold = GoldJob(env["TWELVE_DATA_API_KEY"]) if env.get("TWELVE_DATA_API_KEY") else None
    btc = btcmod.Job()
    replay = replaymod.Job()
    calendar_at: datetime | None = None
    bridge = None  # the MT5 demo account, once its login is saved and the mt5 service has made its token
    calendars = CalendarJob(env.get("FMP_API_KEY") or None)
    if not (args.scan or args.report or args.once):
        try:
            calendars.macro = db.load_macro()
        except Exception:
            db.rollback()
            log.exception("could not load the stored release calendar")
    tracker = watchdog.MismatchTracker()
    backup_dir = env.get("BACKUP_DIR") or os.path.expanduser("~/desk-config/backups")
    if args.scan:
        refresh_calendar(broker, datetime.now(timezone.utc))
    if not (args.scan or args.report or args.once):
        try:
            ready = db.sync_email_secret(env.get("RESEND_API_KEY"), env.get("ALERT_EMAIL_FROM"))
            log.info("watchdog email from the database: %s", "ready" if ready else "off (no RESEND_API_KEY / ALERT_EMAIL_FROM)")
        except Exception:
            db.rollback()
            log.exception("could not copy the email key to Vault; the database's watchdog cannot email")
    if args.report:
        now = datetime.now(timezone.utc)
        if args.report == "last":
            today = now.astimezone(IST).date()  # the latest week whose Friday has passed
            monday = (today - timedelta(days=today.weekday() + (0 if today.weekday() >= 5 else 7))).isoformat()
        else:
            monday = args.report
        try:
            if date.fromisoformat(monday).weekday() != 0:
                raise ValueError
        except ValueError:
            print(f"{monday} is not a Monday (YYYY-MM-DD)")
            db.close()
            return 1
        print("emailed" if send_weekly_report(db, notifier, now, monday, app_url) else "not emailed: set notify email and RESEND_API_KEY")
        db.close()
        return 0
    if args.scan:
        now = datetime.now(timezone.utc)
        if args.scan == "daily":
            print(run_daily_scan(db, broker, now))
        else:
            try:
                _, cutoff = scanner.orb_window(now)
            except scanner.ScanSkip as e:
                print(e)
                db.close()
                return 1
            print(run_orb_scan(db, broker, cutoff))
        db.close()
        return 0

    secrets_file = env.get("DESK_SECRETS_FILE")
    secrets_mtime = os.path.getmtime(secrets_file) if secrets_file and os.path.exists(secrets_file) else None
    try:
        while True:
            if secrets_mtime is not None and os.path.exists(secrets_file) and os.path.getmtime(secrets_file) != secrets_mtime:
                log.info("secrets changed: restarting to use them")
                return 0  # the service restarts the worker, which reads the new file
            now = datetime.now(timezone.utc)
            if not args.once:
                try:
                    if db.ensure():
                        log.warning("database connection was lost; reconnected")
                except Exception:
                    log.exception("database unreachable; trying again in a minute")
                    clock.sleep(60)
                    continue
                try:
                    db.heartbeat(now)
                except Exception:
                    db.rollback()
                    log.exception("heartbeat failed")
            if not args.once and (stay_awake(now) or report.report_due(now, db.last_weekly_report(), IST)
                                  or (bridge is not None and goldmod.gold_open(now) and db.mt5_open_trades())):  # follow an open MT5 trade overnight
                keep_awake()
            if not args.once and active(now) and (calendar_at is None or now - calendar_at >= CALENDAR_EVERY):
                refresh_calendar(broker, now, db)
                calendar_at = now
            if not args.once and active(now):
                for job, fn in (("calendars", lambda: run_calendars(db, calendars, now)),
                                ("scan", lambda: run_scans(db, broker, now)),
                                ("news", lambda: news_due(now, db.last_news_check()) and check_news(db, broker, sec, now)),
                                ("gold", lambda: gold and goldmod.gold_open(now) and run_gold(db, gold, notifier, now, calendars.macro))):
                    try:
                        fn()
                    except Exception:  # one failing job never stops the fill sync
                        db.rollback()
                        log.exception("%s failed", job)
            if not args.once and bridge is None:
                bridge = mt5_bridge(env)
            if not args.once and bridge and (goldmod.gold_open(now) or now.minute % 5 == 0):  # status every 5 minutes when closed
                try:  # after the gold job, so a new signal is entered in the same minute; also outside the desk's hours
                    log.info(mt5mod.run(db, bridge, now))
                except Exception:
                    db.rollback()
                    log.exception("mt5 failed")
            if not args.once and bridge:
                btc_pass(db, btc, notifier, bridge, now, calendars.macro)
            if not args.once:
                try:  # Saturday, outside the trading window
                    check_weekly_report(db, notifier, now, app_url)
                except Exception:
                    db.rollback()
                    log.exception("weekly report failed")
            if args.once or active(now):
                try:
                    log.info("sync %s", sync_once(db, brokers, now))
                    rung = check_alerts(db, broker, notifier, now)
                    if rung:
                        log.info("alerts rung: %d", rung)
                except Exception as e:  # keep looping; the error is shown in the app
                    db.rollback()
                    log.exception("sync failed")
                    db.record_sync(now, error=f"{type(e).__name__}: {e}"[:500])
                    db.commit()
                    if args.once:
                        return 1
            if not args.once and active(now):
                for job, fn in (("watchdog", lambda: run_watchdog(db, brokers, notifier, now, tracker)),
                                ("backup", lambda: backup_due(now, db.last_backup()) and run_backup(db, now, backup_dir))):
                    try:
                        fn()
                    except Exception:
                        db.rollback()
                        log.exception("%s failed", job)
            if not args.once and gold:
                try:
                    replay.check(db, now)
                except Exception:
                    db.rollback()
                    log.exception("gold replay failed to start")
            if args.once:
                return 0
            # End the read transaction before sleeping: an open one blocks schema changes in Supabase.
            db.commit()
            read_gold = gold and active(now) and goldmod.gold_open(now)
            if now.minute % 5 == 0 and (read_gold or bridge):
                wait = goldmod.settle_wait(datetime.now(timezone.utc))
                if wait is not None:
                    clock.sleep(wait)
                if read_gold:
                    gold_pass(db, gold, notifier, bridge, datetime.now(timezone.utc), calendars.macro)
                if bridge:
                    btc_pass(db, btc, notifier, bridge, datetime.now(timezone.utc), calendars.macro)
            clock.sleep(60 - datetime.now().second)
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
