"""Alpaca reads for the worker. GET only: the worker never places, changes or cancels orders.

Alpaca keys carry no read-only scope, so the guard lives here: `_get` is the only
request method and it refuses anything but GET.
"""

from __future__ import annotations

import time
from datetime import date, datetime
from decimal import Decimal

import requests

from .trade_builder import Fill, Plan, ny_date

PAPER_URL = "https://paper-api.alpaca.markets"
LIVE_URL = "https://api.alpaca.markets"
DATA_URL = "https://data.alpaca.markets"


class Alpaca:
    def __init__(self, key_id: str, secret: str, paper: bool = True, feed: str = "iex"):
        self.base = PAPER_URL if paper else LIVE_URL
        self.paper = paper
        self.feed = feed
        self.s = requests.Session()
        self.s.headers.update({"APCA-API-KEY-ID": key_id, "APCA-API-SECRET-KEY": secret, "User-Agent": "day-trading-desk-worker"})
        self._orders: dict[str, dict] = {}

    def _get(self, url: str, params: dict | None = None) -> object:
        for attempt in range(4):
            r = self.s.request("GET", url, params=params, timeout=15)
            if r.status_code == 429 or r.status_code >= 500:
                time.sleep(2**attempt)
                continue
            r.raise_for_status()
            return r.json()
        r.raise_for_status()
        return None

    def positions(self) -> dict[tuple[bool, str], Decimal]:
        """Open positions as (paper, symbol) -> signed shares. Read only."""
        rows = self._get(f"{self.base}/v2/positions") or []
        assert isinstance(rows, list)
        return {(self.paper, r["symbol"]): Decimal(str(r["qty"])) for r in rows if Decimal(str(r["qty"])) != 0}

    def calendar(self, start: date, end: date) -> list[dict]:
        """Trading days from `start` to `end`: date, open and close (New York time)."""
        rows = self._get(f"{self.base}/v2/calendar", {"start": start.isoformat(), "end": end.isoformat()}) or []
        assert isinstance(rows, list)
        return rows

    def fill_activities(self, after: datetime | None) -> list[dict]:
        """FILL activities after `after`, oldest first, across pages."""
        out: list[dict] = []
        params: dict = {"direction": "asc", "page_size": 100}
        if after:
            params["after"] = after.isoformat()
        while True:
            page = self._get(f"{self.base}/v2/account/activities/FILL", params) or []
            assert isinstance(page, list)
            out += page
            if len(page) < 100:
                return out
            params["page_token"] = page[-1]["id"]

    def order(self, order_id: str) -> dict:
        if order_id not in self._orders:
            o = self._get(f"{self.base}/v2/orders/{order_id}", {"nested": "true"})
            assert isinstance(o, dict)
            self._orders[order_id] = o
        return self._orders[order_id]

    def latest_prices(self, symbols: list[str]) -> dict[str, tuple[Decimal, str]]:
        if not symbols:
            return {}
        data = self._get(f"{DATA_URL}/v2/stocks/trades/latest", {"symbols": ",".join(sorted(set(symbols))), "feed": self.feed})
        assert isinstance(data, dict)
        return {s: (Decimal(str(t["p"])), t["t"]) for s, t in (data.get("trades") or {}).items()}

    def snapshots(self, symbols: list[str]) -> dict[str, tuple[Decimal, Decimal | None]]:
        """Last trade price and yesterday's close per symbol."""
        if not symbols:
            return {}
        data = self._get(f"{DATA_URL}/v2/stocks/snapshots", {"symbols": ",".join(sorted(set(symbols))), "feed": self.feed})
        assert isinstance(data, dict)
        out = {}
        for s, snap in data.items():
            if not snap or not snap.get("latestTrade"):
                continue
            prev = (snap.get("prevDailyBar") or {}).get("c")
            out[s] = (Decimal(str(snap["latestTrade"]["p"])), Decimal(str(prev)) if prev is not None else None)
        return out

    def bars(self, symbols: list[str], timeframe: str, start: datetime, end: datetime | None = None,
             adjustment: str = "raw") -> dict[str, list[dict]]:
        """Bars for many symbols, 100 a request, across pages: {SYM: [{t, o, h, l, c, v}, ...]}."""
        out: dict[str, list[dict]] = {}
        syms = sorted(set(symbols))
        for i in range(0, len(syms), 100):
            params: dict = {"symbols": ",".join(syms[i:i + 100]), "timeframe": timeframe, "start": start.isoformat(),
                            "limit": 10000, "adjustment": adjustment, "feed": self.feed, "sort": "asc"}
            if end is not None:
                params["end"] = end.isoformat()
            while True:
                data = self._get(f"{DATA_URL}/v2/stocks/bars", params) or {}
                assert isinstance(data, dict)
                for s, bs in (data.get("bars") or {}).items():
                    out.setdefault(s, []).extend(bs or [])
                token = data.get("next_page_token")
                if not token:
                    break
                params["page_token"] = token
        return out

    def news(self, symbols: list[str], start: datetime, max_pages: int = 4) -> list[dict]:
        """Alpaca news (Benzinga) for the symbols since `start`, newest first."""
        if not symbols:
            return []
        out: list[dict] = []
        params: dict = {"symbols": ",".join(sorted(set(symbols))), "start": start.isoformat(), "limit": 50,
                        "sort": "desc", "include_content": "false"}
        for _ in range(max_pages):
            data = self._get(f"{DATA_URL}/v1beta1/news", params) or {}
            assert isinstance(data, dict)
            out += data.get("news") or []
            token = data.get("next_page_token")
            if not token:
                break
            params["page_token"] = token
        return out

    # -- turning Alpaca objects into builder inputs ---------------------------

    def leg_of(self, order: dict) -> str:
        """entry, stop, target or manual, from the order that filled."""
        if order.get("side") == "buy":
            return "entry"
        kind = order.get("type") or order.get("order_type")
        if kind in ("stop", "stop_limit", "trailing_stop"):
            return "stop"
        if kind == "limit" and order.get("parent_order_id"):
            return "target"
        return "manual"

    def to_fill(self, a: dict) -> Fill:
        o = self.order(a["order_id"])
        return Fill(
            broker_fill_id=a["id"],
            broker_order_id=a["order_id"],
            symbol=a["symbol"],
            side=a["side"] if a["side"] in ("buy", "sell") else "sell",
            qty=Decimal(str(a["qty"])),
            price=Decimal(str(a["price"])),
            filled_at=datetime.fromisoformat(a["transaction_time"].replace("Z", "+00:00")),
            leg=self.leg_of(o),
            paper=self.paper,
        )

    def implied_plan(self, entry_order_id: str) -> Plan | None:
        """Stop and target read from a bracket order's legs, for an entry with no saved plan."""
        o = self.order(entry_order_id)
        stop = target = None
        for leg in o.get("legs") or []:
            if leg.get("stop_price"):
                stop = Decimal(str(leg["stop_price"]))
            elif leg.get("limit_price"):
                target = Decimal(str(leg["limit_price"]))
        if stop is None:
            return None
        submitted = datetime.fromisoformat(o["submitted_at"].replace("Z", "+00:00"))
        return Plan(None, o["symbol"], ny_date(submitted), "untagged", None, stop, target)
