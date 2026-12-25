"""Automatic trading of the gold and Bitcoin signals on an MT5 DEMO account.

The MetaTrader 5 terminal runs under Wine on the Sprite with a small bridge (deploy/mt5/bridge.py); this
module talks to it on 127.0.0.1. It only trades when MT5 reports the account as a demo account, and the
bridge checks the same before every order.

Each new signal becomes one market order of the smallest size, with the signal's stop and its third
target sent to the broker. The worker then follows the signal's ladder on the broker's own prices: past the
first target the stop moves to the fill, past the second it moves to the first target. A trade still open
after four hours (when the signal expires) is closed.

Limits, all checked before an order: one open trade at a time; no new trades after 3 losses or a 6% drop in
an IST day; no order when the live spread is above $0.80, when the signal is more than 5 minutes old, or when
price has already run 30% of the risk past the entry. A skipped signal is recorded with the reason.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from . import gold

log = logging.getLogger(__name__)

LOTS = 0.01
MAX_SPREAD = 0.80
MAX_AGE = timedelta(minutes=5)
MAX_RUN = 0.30  # of the risk, past the entry in the signal's direction
MAX_LOSSES = 3
MAX_DAY_DROP = 0.06
HOLD = {"5min": timedelta(hours=4), "15min": timedelta(hours=12), "1h": timedelta(hours=48)}  # each signal's own life
LABEL = {"5min": "5-minute", "15min": "15-minute", "1h": "1-hour", "4h": "4-hour"}


@dataclass(frozen=True)
class Market:
    """What differs between the markets the desk trades. The order code and the demo lock are the same for all."""
    name: str
    match: str  # the start of the broker's symbol
    hold: dict
    max_spread: float | None = None  # dollars, or
    spread_share: float | None = None  # a share of the signal's risk
    max_risk_share: float | None = None  # of the balance, at the stop
    frame_losses: dict = field(default_factory=dict)  # a timeframe's own daily loss limit, under MAX_LOSSES


GOLD = Market("gold", "XAUUSD", HOLD, max_spread=MAX_SPREAD)


NOTES = {"stop": "Hit the stop.", "target": "Reached the third target.", "time": "Closed at its time limit.",
         "you": "Closed from the desk.", "broker": "Closed in MT5 or by the broker."}


class BridgeError(Exception):
    pass


class Bridge:
    def __init__(self, url: str, token: str, timeout: float = 30):
        self.url, self.token, self.timeout = url.rstrip("/"), token, timeout

    def call(self, op: str, **args) -> dict:
        req = urllib.request.Request(f"{self.url}/{op}", data=json.dumps(args).encode(), method="POST",
                                     headers={"X-Token": self.token, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read()).get("error", "")
            except Exception:
                msg = ""
            raise BridgeError(msg or f"bridge answered {e.code}") from None
        except OSError as e:
            raise BridgeError(f"MT5 bridge not reachable: {e}") from None


def plan(sig: dict, sym: dict, now: datetime, market: Market = GOLD, balance: float | None = None) -> tuple[dict | None, str]:
    """The order for a signal, or None and the reason it is skipped."""
    buy = sig["side"] == "buy"
    bid, ask = float(sym["bid"]), float(sym["ask"])
    spread = round(ask - bid, 2)
    price = ask if buy else bid
    risk = float(sig["risk"])
    created = sig.get("created_at") or now
    if now - created > MAX_AGE:
        return None, f"The signal was {int((now - created).total_seconds() // 60)} minutes old: too late to enter."
    limit = market.max_spread if market.max_spread is not None else (market.spread_share or 0) * risk
    if spread > limit:
        return None, f"Spread was ${spread:.2f}, above the ${limit:.2f} limit."
    run = (price - sig["entry"]) if buy else (sig["entry"] - price)
    if run > MAX_RUN * risk:
        return None, f"Price had already moved ${run:.2f} past the planned entry (limit ${MAX_RUN * risk:.2f}), so it was too late to enter."
    if (buy and price <= sig["stop"]) or (not buy and price >= sig["stop"]):
        return None, "Price was already at the stop."
    gap = float(sym.get("stops_level") or 0) * float(sym.get("point") or 0.01)
    if abs(price - sig["stop"]) < gap or abs(sig["tp3"] - price) < gap:
        return None, "The stop or target is closer than the broker allows."
    lots = max(LOTS, float(sym.get("volume_min") or LOTS))
    if market.max_risk_share is not None:
        loss = (risk + spread) * lots * float(sym.get("contract_size") or 1)
        if not balance or loss > market.max_risk_share * balance:
            return None, f"The stop would risk ${loss:.2f}, above {market.max_risk_share:.0%} of the balance."
    return {"symbol": sym["name"], "side": sig["side"], "volume": lots, "sl": sig["stop"], "tp": sig["tp3"],
            "comment": f"desk {sig['setup']}"[:31]}, f"spread ${spread:.2f}"


def trail(sig: dict, pos: dict, bid: float, ask: float) -> tuple[int, float] | None:
    """(stage, new stop) when price has passed a target since the last move, else None."""
    buy = pos["side"] == "buy"
    price = bid if buy else ask  # the side a close would fill on
    past = (lambda level: price >= level) if buy else (lambda level: price <= level)
    stage = int(pos.get("stage") or 0)
    if stage < 2 and past(sig["tp2"]):
        return 2, sig["tp1"]
    if stage < 1 and past(sig["tp1"]):
        return 1, float(pos["entry"] or pos["price_open"])
    return None


def day_block(trades: list[dict], balance: float, account: list[dict] | None = None) -> str | None:
    """Why no new trade today, from today's closed trades (IST day), or None. The loss count is the market's own;
    the drop counts every desk trade on the account (`account`), so gold and Bitcoin share it."""
    losses = [t for t in trades if t.get("profit") is not None and float(t["profit"]) < 0]
    if len(losses) >= MAX_LOSSES:
        return f"{len(losses)} losses today: no more trades until tomorrow (IST)."
    pnl = sum(float(t["profit"]) for t in (trades if account is None else account) if t.get("profit") is not None)
    start = balance - pnl
    if start > 0 and -pnl >= MAX_DAY_DROP * start:
        return f"Down ${-pnl:.2f} today ({-pnl / start:.0%}): no more trades until tomorrow (IST)."
    return None


def ist_day_start(now: datetime) -> datetime:
    local = now.astimezone(gold.IST)
    return local.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)


def closed_by(deals: list[dict]) -> tuple[str, float | None, float, datetime | None]:
    """How a position closed, its exit price, total profit and close time, from its deals."""
    outs = [d for d in deals if d["entry"] in (1, 3)]  # out, or out by
    profit = round(sum(float(d["profit"]) + float(d["swap"]) + float(d["commission"]) + float(d.get("fee") or 0)
                       for d in deals), 2)
    if not outs:
        return "broker", None, profit, None
    last = outs[-1]
    reason = {4: "stop", 5: "target", 6: "broker"}.get(int(last["reason"]))  # DEAL_REASON_SL, _TP, _SO (stop out)
    if reason is None:
        reason = "time" if "time" in (last.get("comment") or "") else "you" if "you" in (last.get("comment") or "") else "broker"
    return reason, float(last["price"]), profit, datetime.fromtimestamp(int(last["time"]), timezone.utc)


def frame_block(trades: list[dict], tf: str, market: Market) -> str | None:
    limit = market.frame_losses.get(tf)
    n = sum(1 for t in trades if t.get("timeframe") == tf and t.get("profit") is not None and float(t["profit"]) < 0)
    if limit is not None and n >= limit:
        return f"{n} {LABEL.get(tf, tf)} losses today: no more {LABEL.get(tf, tf)} trades until tomorrow (IST)."
    return None


def run(db, bridge: Bridge, now: datetime, market: Market = GOLD, login: int | None = None) -> str:
    """One pass: status, follow and close open trades, then enter new signals. Returns a short summary.
    With `login`, nothing is done unless MT5 is signed in to that account."""
    try:
        st = bridge.call("status")
        if login is not None and st.get("login") != login:
            raise BridgeError("MT5 is signed in to another account, so nothing was done")
        sym = bridge.call("symbol", match=market.match)
        if market.match not in sym["name"]:  # a bridge from before Bitcoin always answers with gold
            raise BridgeError(f"MT5 answered with {sym['name']}, not {market.match}: restart the desk-mt5 service")
    except BridgeError as e:
        db.save_mt5_status({"at": now.isoformat(), "connected": False, "error": str(e)})
        db.commit()
        return f"mt5: {e}"
    status = {"at": now.isoformat(), **{k: st.get(k) for k in ("connected", "demo", "company", "server", "login", "currency",
                                                                "balance", "equity", "trade_allowed")},
              "symbol": sym["name"], "bid": sym["bid"], "ask": sym["ask"], "error": None, "paused": None}
    if not st.get("demo"):
        status["error"] = "This MT5 account is not a demo account. The desk will not trade it."
        db.save_mt5_status(status)
        db.commit()
        return "mt5: not demo, nothing done"
    settings = db.mt5_settings()
    positions = {p["ticket"]: p for p in bridge.call("positions")["positions"]}
    done = []
    for t in db.mt5_open_trades():
        pos = positions.get(int(t["ticket"]))
        if pos is None:  # closed at the broker: stop, target, stop out, or by hand in MT5
            how, exit_, profit, at = closed_by(bridge.call("deals", ticket=int(t["ticket"]))["deals"])
            db.close_mt5_trade(t["id"], {"exit": exit_, "profit": profit, "closed_at": at or now, "closed_by": how,
                                         "note": NOTES[how]})
            done.append(f"closed {t['ticket']} ({how})")
            continue
        sig = db.gold_signal(t["signal_id"])
        why = "you" if settings["close_all"] else "time" if t["opened_at"] and now - t["opened_at"] >= market.hold.get(t.get("timeframe") or "5min", market.hold["5min"]) else None
        if why:
            r = bridge.call("close", ticket=int(t["ticket"]), comment=f"desk {why}")
            if not r.get("ok"):
                done.append(f"close {t['ticket']} failed: {r.get('comment')}")
            continue  # the next pass reads the deals and records the close
        move = trail(sig, {**pos, "stage": t["stage"], "entry": t["entry"]}, float(sym["bid"]), float(sym["ask"])) if sig else None
        if move:
            r = bridge.call("modify", ticket=int(t["ticket"]), sl=move[1])
            if r.get("ok"):
                db.set_mt5_stage(t["id"], move[0], move[1])
                done.append(f"stop to {move[1]:.2f} on {t['ticket']}")
    if settings["close_all"]:
        db.clear_mt5_close_all()
    if settings["on"] and not settings["close_all"]:
        today = db.mt5_closed_since(ist_day_start(now))
        balance = float(st.get("balance") or 0)
        block = day_block(today, balance, db.account_closed_since(ist_day_start(now)))
        frames = settings.get("frames")  # None: every timeframe is traded
        status["paused"] = block
        busy = {t.get("timeframe") or "5min" for t in db.mt5_open_trades()}
        for sig in db.new_gold_signals(now - MAX_AGE):
            tf = sig.get("timeframe") or "5min"
            if frames is not None and tf not in frames:
                db.skip_mt5_trade(sig, f"{LABEL.get(tf, tf)} trades are switched off: signal only.")
                continue
            if tf in busy:
                db.skip_mt5_trade(sig, f"A {LABEL.get(tf, tf)} trade was already open: one per timeframe.")
                continue
            if block or frame_block(today, tf, market):
                db.skip_mt5_trade(sig, block or frame_block(today, tf, market))
                continue
            order, why = plan(sig, sym, now, market, balance)
            if order is None:
                db.skip_mt5_trade(sig, why)
                continue
            r = bridge.call("open", **order)
            if r.get("ok"):
                db.open_mt5_trade(sig, {"symbol": sym["name"], "lots": r.get("volume") or order["volume"], "ticket": r["order"],
                                        "entry": r.get("price"), "spread": round(float(r["ask"]) - float(r["bid"]), 2),
                                        "sl": order["sl"], "tp": order["tp"], "opened_at": now})
                done.append(f"opened {sig['side']} {r['order']}")
                busy.add(tf)
            else:
                db.fail_mt5_trade(sig, f"MT5 refused the order ({r.get('retcode')}): {r.get('comment')}")
    db.save_mt5_status(status)
    db.commit()
    return f"mt5 {market.name}: " + (", ".join(done) or "nothing to do")
