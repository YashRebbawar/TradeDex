"""Postgres reads and writes for the worker (direct connection with the service role)."""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal

import psycopg
from psycopg.rows import dict_row

from .trade_builder import Fill, Limits, Plan, Trade


class DeskDB:
    def __init__(self, dsn: str, user_id: str):
        self.conn = psycopg.connect(dsn, row_factory=dict_row, autocommit=False)
        self.user_id = user_id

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

    def commit(self) -> None:
        self.conn.commit()

    def rollback(self) -> None:
        self.conn.rollback()
