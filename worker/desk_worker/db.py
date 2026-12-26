"""Postgres reads and writes for the worker (direct connection with the service role)."""

from __future__ import annotations

import copy
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .trade_builder import NY, Fill, Limits, Plan, Trade


# A connection left open while the Sprite sleeps can be dropped by the pooler without the socket noticing.
# Keepalives and a TCP user timeout make such a connection fail within about a minute instead of hanging forever.
CONNECT_OPTIONS = {"keepalives": 1, "keepalives_idle": 30, "keepalives_interval": 10, "keepalives_count": 3,
                   "tcp_user_timeout": 60_000, "connect_timeout": 15}


class DeskDB:
    book = "gold"  # the market whose tables the MT5 methods use; see btc()

    def __init__(self, dsn: str, user_id: str):
        self.dsn = dsn
        self.user_id = user_id
        self.conn = self._connect()

    def _connect(self) -> psycopg.Connection:
        return psycopg.connect(self.dsn, row_factory=dict_row, autocommit=False, **CONNECT_OPTIONS)

    def ensure(self) -> bool:
        """Reconnects when the connection is closed or broken. Returns True when it had to."""
        if not (self.conn.closed or self.conn.broken):
            return False
        try:
            self.conn.close()
        except Exception:  # noqa: BLE001 - it is already dead
            pass
        self.conn = self._connect()
        return True

    def close(self) -> None:
        self.conn.close()

    def limits(self) -> Limits:
        row = self.conn.execute(
            "select max_loss_per_trade, max_trades_per_day, entry_window_start, entry_window_end, flat_by "
            "from settings where user_id = %s",
            (self.user_id,),
        ).fetchone()
        if row is None:
            raise RuntimeError("No settings row: open the Settings page once and save.")
        return Limits(**row)

    def last_sync(self) -> datetime | None:
        row = self.conn.execute("select last_fill_sync from worker_state where user_id = %s", (self.user_id,)).fetchone()
        return row["last_fill_sync"] if row else None

    def save_fills(self, fills: list[Fill]) -> int:
        n = 0
        with self.conn.cursor() as cur:
            for f in fills:
                cur.execute(
                    """insert into fills (user_id, broker_fill_id, broker_order_id, order_id, symbol, side, qty, price, filled_at, leg, paper)
                       values (%s, %s, %s, (select id from orders where broker_order_id = %s and user_id = %s), %s, %s, %s, %s, %s, %s, %s)
                       on conflict (user_id, broker_fill_id) do nothing""",
                    (self.user_id, f.broker_fill_id, f.broker_order_id, f.broker_order_id, self.user_id,
                     f.symbol, f.side, f.qty, f.price, f.filled_at, f.leg, f.paper),
                )
                n += cur.rowcount
        return n

    def recent_fills(self, days: int = 7) -> list[Fill]:
        since = datetime.now().astimezone() - timedelta(days=days)
        rows = self.conn.execute(
            "select broker_fill_id, broker_order_id, symbol, side, qty, price, filled_at, leg, paper "
            "from fills where user_id = %s and filled_at >= %s order by filled_at",
            (self.user_id, since),
        ).fetchall()
        return [Fill(**r) for r in rows]

    def plans_since(self, date: str) -> list[Plan]:
        rows = self.conn.execute(
            "select id::text, symbol, date::text, setup, entry, stop, target, flat_by from plans "
            "where user_id = %s and date >= %s and status <> 'expired' order by created_at",
            (self.user_id, date),
        ).fetchall()
        return [Plan(**r) for r in rows]

    def save_trades(self, trades: list[Trade]) -> None:
        """Upsert by the stable trade id. Notes, mood and screenshot are the user's and are never overwritten."""
        with self.conn.cursor() as cur:
            for t in trades:
                p = t.plan
                cur.execute(
                    """insert into trades (id, user_id, plan_id, symbol, setup, date, qty, planned_entry, stop, target, flat_by,
                                           entry_fill, exit_fill, entry_price, entered_at, exit_price, exited_at, exit_reason,
                                           result_usd, result_r, rules_followed, rule_breaks, paper, updated_at)
                       values (%(id)s, %(user)s, %(plan_id)s, %(symbol)s, %(setup)s, %(date)s, %(qty)s, %(planned_entry)s, %(stop)s,
                               %(target)s, %(flat_by)s,
                               (select id from fills where user_id = %(user)s and broker_fill_id = %(entry_fill)s),
                               (select id from fills where user_id = %(user)s and broker_fill_id = %(exit_fill)s),
                               %(entry_price)s, %(entered_at)s, %(exit_price)s, %(exited_at)s, %(exit_reason)s,
                               %(result_usd)s, %(result_r)s, %(rules_followed)s, %(rule_breaks)s, %(paper)s, now())
                       on conflict (id) do update set
                         plan_id = excluded.plan_id, setup = excluded.setup, qty = excluded.qty,
                         planned_entry = excluded.planned_entry, stop = excluded.stop, target = excluded.target,
                         flat_by = excluded.flat_by, exit_fill = excluded.exit_fill, entry_price = excluded.entry_price,
                         exit_price = excluded.exit_price, exited_at = excluded.exited_at, exit_reason = excluded.exit_reason,
                         result_usd = excluded.result_usd, result_r = excluded.result_r,
                         rules_followed = excluded.rules_followed, rule_breaks = excluded.rule_breaks, updated_at = now()""",
                    {
                        "id": t.id, "user": self.user_id, "plan_id": p.id if p else None, "symbol": t.symbol,
                        "setup": p.setup if p and p.stop is not None else "unplanned", "date": t.date, "qty": t.qty,
                        "planned_entry": p.entry if p else None, "stop": p.stop if p else None, "target": p.target if p else None,
                        "flat_by": p.flat_by if p else None, "entry_fill": t.entry_fills[0].broker_fill_id,
                        "exit_fill": t.exit_fills[-1].broker_fill_id if t.exit_price is not None else None,
                        "entry_price": t.entry_price, "entered_at": t.entered_at, "exit_price": t.exit_price,
                        "exited_at": t.exited_at, "exit_reason": t.exit_reason, "result_usd": t.result_usd,
                        "result_r": t.result_r, "rules_followed": t.rules_followed, "rule_breaks": t.rule_breaks, "paper": t.paper,
                    },
                )
                ids = [f.broker_fill_id for f in t.entry_fills + t.exit_fills]
                cur.execute("update fills set trade_id = %s where user_id = %s and broker_fill_id = any(%s)", (t.id, self.user_id, ids))
                if p and p.id and t.exit_price is not None:
                    cur.execute("update plans set status = 'closed' where id = %s and user_id = %s", (p.id, self.user_id))

    def open_trade_symbols(self) -> list[str]:
        rows = self.conn.execute("select distinct symbol from trades where user_id = %s and exit_price is null", (self.user_id,)).fetchall()
        return [r["symbol"] for r in rows]

    def mark_prices(self, prices: dict[str, tuple[Decimal, str]]) -> None:
        with self.conn.cursor() as cur:
            for symbol, (price, at) in prices.items():
                cur.execute(
                    "update trades set last_price = %s, last_price_at = %s where user_id = %s and symbol = %s and exit_price is null",
                    (price, at, self.user_id, symbol),
                )

    def record_sync(self, at: datetime, error: str | None = None) -> None:
        self.conn.execute(
            """insert into worker_state (user_id, last_fill_sync, last_error, updated_at) values (%s, %s, %s, now())
               on conflict (user_id) do update set
                 last_fill_sync = coalesce(excluded.last_fill_sync, worker_state.last_fill_sync),
                 last_error = excluded.last_error, updated_at = now()""",
            (self.user_id, at if error is None else None, error),
        )

    def approved_entry_ids(self) -> set[str] | None:
        """Broker ids of approved entries; None until the Order desk has been used."""
        rows = self.conn.execute(
            "select broker_order_id, approved_at from orders where user_id = %s and kind = 'entry'", (self.user_id,)
        ).fetchall()
        if not rows:
            return None
        return {r["broker_order_id"] for r in rows if r["approved_at"] is not None and r["broker_order_id"]}

    def open_alerts(self) -> list[dict]:
        return self.conn.execute(
            "select id::text, type, symbol, level, time, date::text, note, channel from alerts "
            "where user_id = %s and fired_at is null",
            (self.user_id,),
        ).fetchall()

    def mark_fired(self, alert_id: str, at: datetime, error: str | None) -> bool:
        """Claims the alert so it rings once, even if two workers overlap."""
        cur = self.conn.execute(
            "update alerts set fired_at = %s, error = %s where id = %s and user_id = %s and fired_at is null",
            (at, error, alert_id, self.user_id),
        )
        return cur.rowcount == 1

    def push_subscriptions(self) -> list[dict]:
        return self.conn.execute("select endpoint, p256dh, auth from push_subscriptions where user_id = %s", (self.user_id,)).fetchall()

    def drop_push(self, endpoints: list[str]) -> None:
        if endpoints:
            self.conn.execute("delete from push_subscriptions where user_id = %s and endpoint = any(%s)", (self.user_id, endpoints))

    def notify_email(self) -> str:
        row = self.conn.execute("select notify_email from settings where user_id = %s", (self.user_id,)).fetchone()
        return (row or {}).get("notify_email") or ""

    # -- scanner and news --------------------------------------------------------

    def watchlist(self) -> list[str]:
        return [r["symbol"] for r in self.conn.execute("select symbol from watchlist where user_id = %s", (self.user_id,)).fetchall()]

    def news_symbols(self, today: str) -> list[str]:
        """Watchlist, open positions, today's plans and working tickets: the names news is read for."""
        rows = self.conn.execute(
            """select symbol from watchlist where user_id = %(u)s
               union select symbol from trades where user_id = %(u)s and exit_price is null
               union select symbol from plans where user_id = %(u)s and date = %(d)s
               union select symbol from orders where user_id = %(u)s and status in ('waiting', 'submitting', 'submitted')""",
            {"u": self.user_id, "d": today},
        ).fetchall()
        return sorted({r["symbol"] for r in rows if r["symbol"]})

    def sec_user_agent(self) -> str:
        row = self.conn.execute("select sec_user_agent from settings where user_id = %s", (self.user_id,)).fetchone()
        return (row or {}).get("sec_user_agent") or ""

    def last_daily_scan(self) -> date | None:
        row = self.conn.execute("select last_daily_scan from worker_state where user_id = %s", (self.user_id,)).fetchone()
        return (row or {}).get("last_daily_scan")

    def last_orb_cutoff(self, day: date) -> datetime | None:
        row = self.conn.execute(
            "select max(as_of) as at from scan_runs where user_id = %s and type = 'orb' and trading_date = %s", (self.user_id, day)
        ).fetchone()
        return (row or {}).get("at")

    def save_scan(self, kind: str, day: date, as_of: datetime, started: datetime, finished: datetime,
                  counts: dict, hits: list[dict], note: str | None = None) -> None:
        self.conn.execute(
            """insert into scan_runs (user_id, type, trading_date, as_of, started_at, finished_at, requested, scanned, usable,
                                      failed, cutoff, hits, note)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (self.user_id, kind, day, as_of, started, finished, counts.get("requested", 0), counts.get("fetched", 0),
             counts.get("scanned", 0), counts.get("requested", 0) - counts.get("fetched", 0),
             as_of.astimezone(NY).strftime("%H:%M"), Jsonb(hits), note),
        )
        if kind == "daily":
            self.conn.execute(
                """insert into worker_state (user_id, last_daily_scan, updated_at) values (%s, %s, now())
                   on conflict (user_id) do update set last_daily_scan = excluded.last_daily_scan, updated_at = now()""",
                (self.user_id, day),
            )

    def last_news_check(self) -> datetime | None:
        row = self.conn.execute("select last_news_check from worker_state where user_id = %s", (self.user_id,)).fetchone()
        return (row or {}).get("last_news_check")

    def save_news(self, items: list[dict], at: datetime) -> int:
        """Each story once: a repeat (same source id or same link) is skipped by the unique indexes."""
        n = 0
        with self.conn.cursor() as cur:
            for it in items:
                if it["time"] is None or not it["link"]:
                    continue
                cur.execute(
                    """insert into news_items (user_id, item_id, symbol, source, kind, form, items, important, title, summary, url,
                                               tags, touches, published_at)
                       values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                       on conflict do nothing""",
                    (self.user_id, it["id"], it["ticker"], it["source"], it["kind"], it.get("form"), it.get("items") or [],
                     bool(it.get("important")), it["title"][:500], (it.get("summary") or "")[:1000], it["link"],
                     it.get("tags") or [], it.get("touches") or [], it["time"]),
                )
                n += cur.rowcount
        self.conn.execute(
            """insert into worker_state (user_id, last_news_check, updated_at) values (%s, %s, now())
               on conflict (user_id) do update set last_news_check = excluded.last_news_check, updated_at = now()""",
            (self.user_id, at),
        )
        return n

    # -- weekly report -----------------------------------------------------------

    def review_trades(self) -> list[dict]:
        """Every trade, in the shape src/lib/weekly.ts reads (camelCase, numbers as floats, times as ISO in UTC)."""
        rows = self.conn.execute(
            """select id::text, plan_id::text, symbol, setup, date::text, entered_at, exited_at, exit_reason,
                      result_usd, result_r, rule_breaks, paper, reviewed_at
               from trades where user_id = %s order by entered_at, id""",
            (self.user_id,),
        ).fetchall()
        iso = lambda t: t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if t else None  # noqa: E731
        num = lambda x: float(x) if x is not None else None  # noqa: E731
        return [
            {"id": r["id"], "planId": r["plan_id"], "symbol": r["symbol"], "setup": r["setup"], "date": r["date"],
             "enteredAt": iso(r["entered_at"]), "exitedAt": iso(r["exited_at"]), "exitReason": r["exit_reason"],
             "resultUsd": num(r["result_usd"]), "resultR": num(r["result_r"]), "ruleBreaks": list(r["rule_breaks"] or []),
             "paper": r["paper"], "reviewedAt": iso(r["reviewed_at"])}
            for r in rows
        ]

    def plan_replays(self, ids: list[str]) -> dict[str, dict]:
        """Replay odds saved with each plan, for plans whose replay ran (as planReplays in the app)."""
        if not ids:
            return {}
        rows = self.conn.execute(
            "select id::text, replay from plans where user_id = %s and id::text = any(%s) and replay is not null",
            (self.user_id, ids),
        ).fetchall()
        out = {}
        for r in rows:
            rp = r["replay"] or {}
            if rp.get("ok"):
                out[r["id"]] = {k: float(rp[k]) for k in ("pTarget", "pStop", "pNeither", "avgR")}
        return out

    def last_weekly_report(self) -> date | None:
        row = self.conn.execute("select last_weekly_report from worker_state where user_id = %s", (self.user_id,)).fetchone()
        return (row or {}).get("last_weekly_report")

    def record_weekly_report(self, monday: date) -> None:
        self.conn.execute(
            """insert into worker_state (user_id, last_weekly_report, updated_at) values (%s, %s, now())
               on conflict (user_id) do update set last_weekly_report = excluded.last_weekly_report, updated_at = now()""",
            (self.user_id, monday),
        )

    # -- watchdog -------------------------------------------------------------------

    def heartbeat(self, at: datetime) -> None:
        """Tells the database's watchdog the worker is alive. Committed at once."""
        self.conn.execute(
            """insert into worker_state (user_id, heartbeat_at, updated_at) values (%s, %s, now())
               on conflict (user_id) do update set heartbeat_at = excluded.heartbeat_at""",
            (self.user_id, at),
        )
        self.conn.commit()

    def sync_status(self) -> tuple[datetime | None, str | None]:
        row = self.conn.execute("select last_fill_sync, last_error from worker_state where user_id = %s", (self.user_id,)).fetchone()
        return (row["last_fill_sync"], row["last_error"]) if row else (None, None)

    def desk_positions(self) -> dict[tuple[bool, str], Decimal]:
        """Shares still open per (paper, symbol), from the fills of trades with no exit."""
        rows = self.conn.execute(
            """select t.paper, t.symbol, sum(case when f.side = 'buy' then f.qty else -f.qty end) as qty
                 from trades t join fills f on f.trade_id = t.id
                where t.user_id = %s and t.exit_price is null
                group by t.paper, t.symbol""",
            (self.user_id,),
        ).fetchall()
        return {(r["paper"], r["symbol"]): Decimal(r["qty"]) for r in rows if Decimal(r["qty"]) != 0}

    def open_incident_kinds(self) -> set[str]:
        rows = self.conn.execute(
            "select kind from watchdog_events where user_id = %s and resolved_at is null", (self.user_id,)
        ).fetchall()
        return {r["kind"] for r in rows}

    def open_incident(self, kind: str, severity: str, message: str, detail: dict) -> str | None:
        """Opens an incident unless one of that kind is already open. Returns its id when new."""
        row = self.conn.execute(
            """insert into watchdog_events (user_id, kind, severity, message, detail) values (%s, %s, %s, %s, %s)
               on conflict (user_id, kind) where resolved_at is null do nothing returning id::text""",
            (self.user_id, kind, severity, message, Jsonb(detail)),
        ).fetchone()
        return row["id"] if row else None

    def incident_notified(self, incident_id: str, ok: bool, error: str | None) -> None:
        self.conn.execute(
            "update watchdog_events set notified_at = case when %s then now() end, notify_error = %s where id = %s",
            (ok, error, incident_id),
        )

    def resolve_incidents(self, kinds: set[str]) -> None:
        if kinds:
            self.conn.execute(
                "update watchdog_events set resolved_at = now() where user_id = %s and kind = any(%s) and resolved_at is null",
                (self.user_id, list(kinds)),
            )

    def save_sessions(self, rows: list[tuple[date, datetime, datetime]]) -> None:
        """Alpaca's trading sessions, so the database's watchdog knows when the market is open."""
        with self.conn.cursor() as cur:
            cur.executemany(
                """insert into market_sessions (date, open_at, close_at) values (%s, %s, %s)
                   on conflict (date) do update set open_at = excluded.open_at, close_at = excluded.close_at""",
                rows,
            )
            if rows:
                cur.execute("delete from market_sessions where date between %s and %s and not (date = any(%s))",
                            (rows[0][0], rows[-1][0], [r[0] for r in rows]))

    def sync_email_secret(self, resend_key: str | None, sender: str | None) -> bool:
        """Copies the Resend key into Supabase Vault, so the database can email you when the worker is down.
        The value goes from this machine straight to Vault; it is never logged. Returns whether a key is in place."""
        for name, value in (("watchdog_resend_key", resend_key), ("watchdog_email_from", sender)):
            row = self.conn.execute("select id from vault.secrets where name = %s", (name,)).fetchone()
            if value and row:
                self.conn.execute("select vault.update_secret(%s, %s)", (row["id"], value))
            elif value:
                self.conn.execute("select vault.create_secret(%s, %s)", (value, name))
            elif row:
                self.conn.execute("delete from vault.secrets where id = %s", (row["id"],))
        self.conn.commit()
        return bool(resend_key and sender)

    # -- backup -----------------------------------------------------------------------

    BACKUP_TABLES = ("settings", "watchlist", "plans", "orders", "fills", "trades", "alerts", "scan_runs", "news_items",
                     "audit_log", "worker_state", "watchdog_events")

    def backup_rows(self) -> dict[str, list[dict]]:
        """Every row of yours, table by table (secrets and push keys left out)."""
        return {t: self.conn.execute(f"select * from {t} where user_id = %s", (self.user_id,)).fetchall()  # noqa: S608
                for t in self.BACKUP_TABLES}

    def last_backup(self) -> date | None:
        row = self.conn.execute("select last_backup from worker_state where user_id = %s", (self.user_id,)).fetchone()
        return (row or {}).get("last_backup")

    def record_backup(self, day: date, size: int) -> None:
        self.conn.execute(
            "update worker_state set last_backup = %s, last_backup_bytes = %s where user_id = %s", (day, size, self.user_id)
        )

    def commit(self) -> None:
        self.conn.commit()

    def rollback(self) -> None:
        self.conn.rollback()

    # Gold signals ------------------------------------------------------------------------------

    def gold_credits(self, today: date, default_cap: int) -> dict:
        row = self.conn.execute(
            "select credits_day, credits_used, credits_cap, exhausted_until from gold_state where user_id = %s", (self.user_id,)
        ).fetchone()
        if row is None:
            return {"day": today, "used": 0, "cap": default_cap, "exhausted_until": None}
        return {"day": row["credits_day"] or today, "used": row["credits_used"], "cap": row["credits_cap"],
                "exhausted_until": row["exhausted_until"]}

    def save_gold_state(self, at: datetime, credits, reading=None, error: str | None = None, pace: int | None = None) -> None:
        """One row per user: the latest reading, the credit count and the last error. A reading of None keeps the last one."""
        r = reading
        snapshot = None if r is None else Jsonb({
            "session": r.session, "trend15": r.trend15, "support": r.support, "resistance": r.resistance,
            "indicators": r.indicators, "gates": r.gates})
        self.conn.execute(
            """insert into gold_state (user_id, updated_at, read_at, price, state, reason, snapshot, credits_day, credits_used,
                                      exhausted_until, pace, last_error)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               on conflict (user_id) do update set
                 updated_at = excluded.updated_at,
                 read_at = coalesce(excluded.read_at, gold_state.read_at),
                 price = coalesce(excluded.price, gold_state.price),
                 state = coalesce(excluded.state, gold_state.state),
                 reason = coalesce(excluded.reason, gold_state.reason),
                 snapshot = coalesce(excluded.snapshot, gold_state.snapshot),
                 credits_day = excluded.credits_day, credits_used = excluded.credits_used,
                 exhausted_until = excluded.exhausted_until, pace = coalesce(excluded.pace, gold_state.pace),
                 last_error = excluded.last_error""",
            (self.user_id, at, r.at if r else None, r.price if r else None, r.state if r else None, r.reason if r else None,
             snapshot, credits.day, credits.used, credits.exhausted_until, pace, error),
        )

    def gold_windows(self):
        row = self.conn.execute("select windows from gold_state where user_id = %s", (self.user_id,)).fetchone()
        return row["windows"] if row else None

    def save_gold_frames(self, frames: dict) -> None:
        self.conn.execute("update gold_state set frames = %s where user_id = %s", (Jsonb(frames), self.user_id))

    def save_gold_backtest(self, data: dict) -> None:
        self.conn.execute(
            """insert into gold_state (user_id, backtest) values (%s, %s)
               on conflict (user_id) do update set backtest = excluded.backtest""", (self.user_id, Jsonb(data)))

    REPLAY = ("at", "timeframe", "side", "setup", "session", "ist_block", "with_trend", "confidence", "awake", "result", "r", "risk", "pnl_usd")

    def gold_replay(self) -> dict | None:
        row = self.conn.execute("select replay from gold_state where user_id = %s", (self.user_id,)).fetchone()
        return row["replay"] if row else None

    def save_gold_replay(self, trades: list[dict], state: dict) -> None:
        """Replaces the last replay's trades."""
        self.conn.execute("delete from gold_replay_trades where user_id = %s", (self.user_id,))
        with self.conn.cursor() as cur:
            cur.executemany(f"insert into gold_replay_trades (user_id, {', '.join(self.REPLAY)}) values (%s{', %s' * len(self.REPLAY)}) "
                            "on conflict do nothing", [(self.user_id, *(t[k] for k in self.REPLAY)) for t in trades])
        self.conn.execute("""insert into gold_state (user_id, replay) values (%s, %s)
                             on conflict (user_id) do update set replay = excluded.replay""", (self.user_id, Jsonb(state)))

    def fail_gold_replay(self, at: datetime, error: str) -> None:
        """Keeps the last good replay, with the reason that this one failed."""
        self.conn.execute("""insert into gold_state (user_id, replay) values (%(u)s, %(e)s)
                             on conflict (user_id) do update set replay = coalesce(gold_state.replay, '{}'::jsonb) || excluded.replay""",
                          {"u": self.user_id, "e": Jsonb({"error": error, "tried_at": at.isoformat()})})

    def add_gold_credits(self, day: date, n: int) -> None:
        self.conn.execute("update gold_state set credits_used = credits_used + %s where user_id = %s and credits_day = %s", (n, self.user_id, day))

    def save_gold_signal(self, s: dict) -> str | None:
        """Each setup once per candle. Returns the new id, or None when it was already saved."""
        row = self.conn.execute(
            """insert into gold_signals (user_id, candle_at, timeframe, side, setup, entry, stop, tp1, tp2, tp3, risk, confidence,
                                         checklist, reasoning)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               on conflict (user_id, timeframe, candle_at, setup, side) do nothing returning id""",
            (self.user_id, s["candle_at"], s.get("timeframe", "5min"), s["side"], s["setup"], s["entry"], s["stop"], s["tp1"], s["tp2"], s.get("tp3"), s["risk"],
             s["confidence"], Jsonb(s["checklist"]), s["reasoning"]),
        ).fetchone()
        return str(row["id"]) if row else None

    def open_gold_signals(self) -> list[dict]:
        rows = self.conn.execute(
            "select id, candle_at, timeframe, side, setup, risk, entry, stop, tp1, tp2, tp3 from gold_signals where user_id = %s and outcome = 'open'",
            (self.user_id,),
        ).fetchall()
        return [{**r, **{k: (None if r[k] is None else float(r[k])) for k in ("entry", "stop", "tp1", "tp2", "tp3", "risk")}} for r in rows]

    def set_gold_outcome(self, sid, result: str, at: datetime, r: float) -> None:
        self.conn.execute("update gold_signals set outcome = %s, outcome_at = %s, result_r = %s where id = %s and user_id = %s",
                          (result, at, r, sid, self.user_id))

    # Gold paper trading ---------------------------------------------------------------------------

    def gold_rules(self) -> dict | None:
        row = self.conn.execute("select rules from gold_state where user_id = %s", (self.user_id,)).fetchone()
        return row["rules"] if row else None

    def paper_balance(self, start: float) -> float:
        row = self.conn.execute(
            "select coalesce(sum(pnl_usd), 0) as p from gold_paper_trades where user_id = %s and status = 'closed'",
            (self.user_id,)).fetchone()
        return start + float(row["p"])

    def open_paper(self, signal_id, t: dict) -> None:
        self.conn.execute(
            """insert into gold_paper_trades (user_id, signal_id, timeframe, side, setup, opened_at, entry, spread, lots,
                                              risk_usd, balance_before, context)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) on conflict (signal_id) do nothing""",
            (self.user_id, signal_id, t["timeframe"], t["side"], t["setup"], t["opened_at"], t["entry"], t["spread"], t["lots"],
             t["risk_usd"], t["balance_before"], Jsonb(t["context"])))

    def paper_for(self, signal_id) -> dict | None:
        return self.conn.execute("select * from gold_paper_trades where signal_id = %s and user_id = %s and status = 'open'",
                                 (signal_id, self.user_id)).fetchone()

    def close_paper(self, trade_id, c: dict) -> None:
        self.conn.execute(
            """update gold_paper_trades set status = 'closed', result = %s, closed_at = %s, r = %s, pnl_usd = %s, mae = %s,
                   mfe = %s, minutes = %s, tags = %s, went_well = %s, went_wrong = %s, learned = %s, lesson_by = %s, lesson_at = %s
               where id = %s and user_id = %s""",
            (c["result"], c["closed_at"], c["r"], c["pnl_usd"], c["mae"], c["mfe"], c["minutes"], c["tags"], c["went_well"],
             c["went_wrong"], c["learned"], c["lesson_by"], c["lesson_at"], trade_id, self.user_id))

    def closed_paper(self) -> list[dict]:
        return self.conn.execute(
            "select setup, timeframe, context, pnl_usd, risk_usd from gold_paper_trades where user_id = %s and status = 'closed'",
            (self.user_id,)).fetchall()

    def save_learning(self, data: dict) -> None:
        self.conn.execute("update gold_state set learning = %s where user_id = %s", (Jsonb(data), self.user_id))

    # Calendars ----------------------------------------------------------------------------------

    def save_macro(self, events, fetched_at: datetime) -> None:
        """Replaces the upcoming releases with the latest calendar; past ones older than 30 days go."""
        uid = self.user_id
        self.conn.execute("delete from macro_events where user_id = %s and (at >= %s or at < %s)",
                          (uid, fetched_at - timedelta(days=1), fetched_at - timedelta(days=30)))
        with self.conn.cursor() as cur:
            cur.executemany(
                """insert into macro_events (user_id, key, at, time_known, name, kind, top, source, fetched_at)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                   on conflict (user_id, key) do update set at = excluded.at, time_known = excluded.time_known,
                     name = excluded.name, kind = excluded.kind, top = excluded.top, source = excluded.source,
                     fetched_at = excluded.fetched_at""",
                [(uid, e.key, e.at, e.time_known, e.name, e.kind, e.top, e.source, fetched_at) for e in events])

    def load_macro(self):
        """The stored calendar, so a restarted worker has it before its first fetch. None when never fetched."""
        from .events import Macro, MacroEvent
        feed = self.conn.execute("select fetched_at from calendar_feeds where user_id = %s and feed = 'macro'",
                                 (self.user_id,)).fetchone()
        if not feed or feed["fetched_at"] is None:
            return None
        rows = self.conn.execute("select key, at, time_known, name, kind, top, source from macro_events where user_id = %s order by at",
                                 (self.user_id,)).fetchall()
        return Macro([MacroEvent(**r) for r in rows], feed["fetched_at"])

    def save_earnings(self, rows: list[dict], start: date, end: date, fetched_at: datetime) -> int:
        """Replaces the dates in [start, end]; dates more than 30 days old go. Then fills Watchlist dates that are
        empty or already past with the next date found. Returns how many Watchlist rows changed."""
        uid = self.user_id
        self.conn.execute("delete from earnings_dates where user_id = %s and ((day between %s and %s) or day < %s)",
                          (uid, start, end, start - timedelta(days=30)))
        with self.conn.cursor() as cur:
            cur.executemany(
                """insert into earnings_dates (user_id, symbol, day, eps_estimate, fetched_at) values (%s, %s, %s, %s, %s)
                   on conflict (user_id, symbol, day) do update set eps_estimate = excluded.eps_estimate, fetched_at = excluded.fetched_at""",
                [(uid, r["symbol"], r["day"], r["eps_estimate"], fetched_at) for r in rows])
            cur.execute(
                """update watchlist w set next_earnings = e.day
                   from (select symbol, min(day) as day from earnings_dates where user_id = %s and day >= %s group by symbol) e
                   where w.user_id = %s and w.symbol = e.symbol and (w.next_earnings is null or w.next_earnings < %s)""",
                (uid, start, uid, start))
            return cur.rowcount

    def set_feed(self, feed: str, at: datetime, ok: bool, rows: int = 0, error: str | None = None) -> None:
        self.conn.execute(
            """insert into calendar_feeds (user_id, feed, fetched_at, rows, last_error, updated_at) values (%s, %s, %s, %s, %s, %s)
               on conflict (user_id, feed) do update set
                 fetched_at = coalesce(excluded.fetched_at, calendar_feeds.fetched_at),
                 rows = case when excluded.fetched_at is null then calendar_feeds.rows else excluded.rows end,
                 last_error = excluded.last_error, updated_at = excluded.updated_at""",
            (self.user_id, feed, at if ok else None, rows, error, at))

    # Gold on an MT5 demo account ----------------------------------------------------------------------

    def mt5_settings(self) -> dict:
        row = self.conn.execute(f"select * from {self.book}_state where user_id = %s", (self.user_id,)).fetchone()
        return {"on": bool(row and row["mt5_on"]), "close_all": bool(row and row["mt5_close_all"]),
                "frames": (row or {}).get("trade_frames")}

    def clear_mt5_close_all(self) -> None:
        self.conn.execute(f"update {self.book}_state set mt5_close_all = false, mt5_on = false where user_id = %s", (self.user_id,))

    def save_mt5_status(self, status: dict) -> None:
        self.conn.execute(
            f"""insert into {self.book}_state (user_id, mt5_status) values (%s, %s)
               on conflict (user_id) do update set mt5_status = excluded.mt5_status""", (self.user_id, Jsonb(status)))

    def gold_signal(self, signal_id) -> dict | None:
        r = self.conn.execute(f"select id, side, entry, stop, tp1, tp2, tp3, risk from {self.book}_signals where id = %s and user_id = %s",
                              (signal_id, self.user_id)).fetchone()
        return {**r, **{k: float(r[k]) for k in ("entry", "stop", "tp1", "tp2", "tp3", "risk") if r[k] is not None}} if r else None

    def new_gold_signals(self, since: datetime) -> list[dict]:
        """Open signals of every timeframe saved since `since` that have no MT5 row yet, oldest first."""
        rows = self.conn.execute(
            f"""select s.id, s.created_at, s.timeframe, s.side, s.setup, s.entry, s.stop, s.tp1, s.tp2, s.tp3, s.risk from {self.book}_signals s
               where s.user_id = %s and s.outcome = 'open' and s.created_at >= %s and s.tp3 is not null
                 and not exists (select 1 from {self.book}_mt5_trades m where m.signal_id = s.id)
               order by s.created_at""", (self.user_id, since)).fetchall()
        return [{**r, **{k: float(r[k]) for k in ("entry", "stop", "tp1", "tp2", "tp3", "risk")}} for r in rows]

    def mt5_open_trades(self) -> list[dict]:
        return self.conn.execute(f"select * from {self.book}_mt5_trades where user_id = %s and status = 'open'", (self.user_id,)).fetchall()

    def mt5_closed_since(self, since: datetime) -> list[dict]:
        return self.conn.execute(f"select profit, timeframe from {self.book}_mt5_trades where user_id = %s and status = 'closed' and closed_at >= %s",
                                 (self.user_id, since)).fetchall()

    def account_closed_since(self, since: datetime) -> list[dict]:
        """Today's closed desk trades in every market: they share one MT5 account."""
        return self.conn.execute(
            """select profit from gold_mt5_trades where user_id = %(u)s and status = 'closed' and closed_at >= %(s)s
               union all select profit from btc_mt5_trades where user_id = %(u)s and status = 'closed' and closed_at >= %(s)s""",
            {"u": self.user_id, "s": since}).fetchall()

    def _mt5_row(self, sig: dict, status: str, note: str, t: dict | None = None) -> None:
        t = t or {}
        self.conn.execute(
            f"""insert into {self.book}_mt5_trades (user_id, signal_id, timeframe, status, note, symbol, side, lots, ticket, wanted, entry, spread,
                                            sl, tp, opened_at)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) on conflict (signal_id) do nothing""",
            (self.user_id, sig["id"], sig.get("timeframe") or "5min", status, note, t.get("symbol"), sig["side"], t.get("lots"),
             t.get("ticket"), sig["entry"], t.get("entry"), t.get("spread"), t.get("sl"), t.get("tp"), t.get("opened_at")))

    def open_mt5_trade(self, sig: dict, t: dict) -> None:
        self._mt5_row(sig, "open", "", t)

    def skip_mt5_trade(self, sig: dict, why: str) -> None:
        self._mt5_row(sig, "skipped", why)

    def fail_mt5_trade(self, sig: dict, why: str) -> None:
        self._mt5_row(sig, "failed", why)

    def set_mt5_stage(self, trade_id, stage: int, sl: float) -> None:
        self.conn.execute(f"update {self.book}_mt5_trades set stage = %s, sl = %s where id = %s and user_id = %s", (stage, sl, trade_id, self.user_id))

    def close_mt5_trade(self, trade_id, c: dict) -> None:
        self.conn.execute(
            f"""update {self.book}_mt5_trades set status = 'closed', exit = %s, profit = %s, closed_at = %s, closed_by = %s, note = %s
               where id = %s and user_id = %s""",
            (c["exit"], c["profit"], c["closed_at"], c["closed_by"], c["note"], trade_id, self.user_id))

    # Bitcoin -----------------------------------------------------------------------------------

    def btc(self) -> "DeskDB":
        """The same connection with the MT5 methods above pointed at the Bitcoin tables. Take a new one for each use:
        a reconnect replaces the connection."""
        b = copy.copy(self)
        b.book = "btc"
        return b

    def save_btc_state(self, at: datetime, d: dict | None, error: str | None = None) -> None:
        d = d or {}
        self.conn.execute(
            """insert into btc_state (user_id, updated_at, read_at, price, spread, frames, mood, last_error) values (%s, now(), %s, %s, %s, %s, %s, %s)
               on conflict (user_id) do update set updated_at = now(), read_at = coalesce(excluded.read_at, btc_state.read_at),
                 price = coalesce(excluded.price, btc_state.price), spread = coalesce(excluded.spread, btc_state.spread),
                 frames = coalesce(btc_state.frames, '{}') || coalesce(excluded.frames, '{}'), mood = coalesce(excluded.mood, btc_state.mood),
                 last_error = excluded.last_error""",
            (self.user_id, at if d else None, d.get("price"), d.get("spread"), Jsonb(d["frames"]) if d else None,
             Jsonb(d["mood"]) if d.get("mood") else None, error))

    def open_btc_signals(self) -> list[dict]:
        rows = self.conn.execute("select * from btc_signals where user_id = %s and outcome = 'open'", (self.user_id,)).fetchall()
        return [{**r, **{k: float(r[k]) for k in ("entry", "stop", "tp1", "tp2", "tp3", "risk", "spread")}} for r in rows]

    def save_btc_signal(self, s: dict) -> str | None:
        """The new signal's id, or None when this candle's signal is already saved."""
        row = self.conn.execute(
            """insert into btc_signals (user_id, candle_at, timeframe, side, setup, entry, stop, tp1, tp2, tp3, risk, spread, reasoning)
               values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) on conflict do nothing returning id""",
            (self.user_id, s["candle_at"], s["timeframe"], s["side"], s["setup"], s["entry"], s["stop"], s["tp1"], s["tp2"], s["tp3"],
             s["risk"], s["spread"], s["reasoning"])).fetchone()
        return str(row["id"]) if row else None

    def close_btc_signal(self, sid, c: dict) -> None:
        self.conn.execute(
            """update btc_signals set outcome = %s, outcome_at = %s, result_r = %s, pnl_usd = %s, pattern = %s, lesson = %s
               where id = %s and user_id = %s""",
            (c["outcome"], c["at"], c["r"], c["pnl"], c["pattern"], c["lesson"], sid, self.user_id))
