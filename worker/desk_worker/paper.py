"""Paper trading of the gold signals on a simulated Exness Standard account, with a lesson from every trade.

The account starts at $100 and trades the smallest size, 0.01 lot (1 ounce: $1 a point). A Standard account
has no commission; the cost is the spread, modelled here by time of day because the free data has no bid
and ask. Exness publishes yesterday's average spreads on its contract specifications page; the figures
below sit in the range quoted for XAUUSD on Standard accounts ($0.16-0.35 an ounce in liquid hours) and are
an estimate. Swap is not charged: a 5-minute trade closes within 4 hours, and swap varies by account.

Each closed trade gets a lesson written by rules from its path (what went well, what went wrong, what it
showed). The daily Claude review rewrites those lessons and decides the learned rules, which `blocked`
applies to new signals.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from . import gold
from .gold import Candle

START = 100.0
LOTS = 0.01
OUNCES_PER_LOT = 100

# Modelled spread in dollars per ounce by UTC hour; wider around the daily reopen and in the Asian session.
SPREAD_LIQUID = 0.22  # London and New York
SPREAD_ASIA = 0.32
SPREAD_THIN = 0.60  # the first 15 minutes after the daily reopen, the last 15 before the Friday close
SPREAD_RELEASE = 2.0  # times the usual spread inside a top US release window


def spread(at: datetime, near_release: bool = False) -> float:
    if gold.spread_window(at):
        s = SPREAD_THIN
    else:
        h = at.astimezone(timezone.utc).hour
        s = SPREAD_LIQUID if 7 <= h < 21 else SPREAD_ASIA
    return round(s * (SPREAD_RELEASE if near_release else 1), 2)


def ounces(lots: float = LOTS) -> float:
    return lots * OUNCES_PER_LOT


def ist_block(at: datetime) -> str:
    h = at.astimezone(gold.IST).hour // 3 * 3
    return f"{h:02d}:00-{(h + 3) % 24:02d}:00"


def context(sig: dict, reading: gold.Reading, now: datetime) -> dict:
    """What the market looked like at entry, for the analysis and the learned rules."""
    trend = reading.trend15
    with_trend = (trend == "up" and sig["side"] == "buy") or (trend == "down" and sig["side"] == "sell")
    ind = reading.indicators or {}
    return {"session": reading.session, "ist_block": ist_block(now), "trend": trend, "with_trend": with_trend,
            "confidence": sig.get("confidence"), "atr": ind.get("atr5") if sig.get("timeframe", "5min") == "5min" else None,
            "rsi": ind.get("rsi5"), "risk_points": sig["risk"]}


def open_trade(sig: dict, balance: float, ctx: dict, now: datetime, near_release: bool = False) -> dict | None:
    """The paper trade for a new signal, or None when the balance cannot cover the loss at the stop."""
    sp = spread(now, near_release)
    oz = ounces()
    risk_usd = round((sig["risk"] + sp) * oz, 2)
    if balance < risk_usd:
        return None
    return {"timeframe": sig.get("timeframe", "5min"), "side": sig["side"], "setup": sig["setup"], "opened_at": now,
            "entry": sig["entry"], "spread": sp, "lots": LOTS, "risk_usd": risk_usd, "balance_before": round(balance, 2),
            "context": ctx}


def path(sig: dict, candles: list[Candle], until: datetime, step: timedelta) -> tuple[float, float]:
    """Worst move against and best move in favour, in points, from the signal to `until`."""
    side = 1 if sig["side"] == "buy" else -1
    mae = mfe = 0.0
    frame = gold.FRAMES.get(sig.get("timeframe") or "5min", gold.FRAMES["5min"])
    entered = sig["candle_at"] + timedelta(minutes=frame.minutes)
    for c in candles:
        if c.at < entered or c.at > until:
            continue
        against = (sig["entry"] - c.l) if side == 1 else (c.h - sig["entry"])
        favour = (c.h - sig["entry"]) if side == 1 else (sig["entry"] - c.l)
        mae, mfe = max(mae, against), max(mfe, favour)
    return round(mae, 2), round(mfe, 2)


def close_trade(trade: dict, sig: dict, result: str, at: datetime, r: float, candles: list[Candle],
                step: timedelta = timedelta(minutes=5)) -> dict:
    oz = float(trade["lots"]) * OUNCES_PER_LOT
    risk = float(sig["risk"]) if sig.get("risk") is not None else abs(sig["entry"] - sig["stop"])
    pnl = round(r * risk * oz - float(trade["spread"]) * oz, 2)
    mae, mfe = path(sig, candles, at, step)
    opened = trade["opened_at"]
    minutes = max(0, int((at - opened).total_seconds() // 60)) if opened else None
    out = {"result": result, "closed_at": at, "r": round(r, 3), "pnl_usd": pnl, "mae": mae, "mfe": mfe, "minutes": minutes}
    out.update(lesson({**trade, **out}, sig))
    return out


def lesson(t: dict, sig: dict) -> dict:
    """Tags and a plain lesson from the trade's path, written by rules; the daily Claude review rewrites it."""
    risk = float(sig.get("risk") or abs(sig["entry"] - sig["stop"]))
    to_tp1 = abs(sig["tp1"] - sig["entry"])
    ctx = t.get("context") or {}
    tags, well, wrong = [], [], []
    res, mae, mfe, mins = t["result"], float(t["mae"]), float(t["mfe"]), t.get("minutes") or 0
    if res == "stop":
        if mfe < 0.3 * to_tp1:
            tags.append("wrong_direction")
            wrong.append(f"Price never moved its way: the best it did was {mfe:.1f} points before the stop.")
        elif mfe >= 0.8 * to_tp1:
            tags.append("target_too_far")
            wrong.append(f"It came within {to_tp1 - mfe:.1f} points of the first target, then reversed to the stop.")
        else:
            wrong.append(f"It went {mfe:.1f} points its way, less than half the {to_tp1:.1f} to the first target, then failed.")
        if mins <= 10:
            tags.append("quick_stop")
            wrong.append(f"The stop was hit within {mins} minutes: the level did not hold at all.")
    if res in ("tp1", "tp2", "tp3"):
        well.append(f"Reached the {'first' if res == 'tp1' else 'second' if res == 'tp2' else 'third'} target in {mins} minutes.")
        if res != "tp3":
            well.append("Moving the stop after the first target kept part of the gain.")
        if mae <= 0.3 * risk:
            tags.append("clean_entry")
            well.append(f"Clean entry: it went only {mae:.1f} points against before working.")
    if res == "expired":
        tags.append("no_follow_through")
        wrong.append(f"No follow-through: after the time limit it was {float(t['r']):+.2f}R and closed at the market.")
    if not ctx.get("with_trend", True):
        tags.append("against_trend")
        (wrong if res == "stop" else well).append(
            "Traded against the higher-timeframe trend." if res == "stop" else "Worked even against the higher-timeframe trend.")
    elif res == "stop":
        well.append("It was with the higher-timeframe trend, so the setup itself was in line with the rules.")
    cost = float(t["spread"]) * float(t["lots"]) * OUNCES_PER_LOT
    if float(t["spread"]) > SPREAD_ASIA:
        tags.append("wide_spread")
        wrong.append(f"The spread was wide (${t['spread']:.2f} an ounce), costing ${cost:.2f}.")
    if ctx.get("session") and ("Asian" in ctx["session"] or "Sydney" in ctx["session"]):
        tags.append("asia")
    learned = {
        "wrong_direction": "A level that gives nothing back in the first candles is a weak level: count how often this setup fails at once.",
        "target_too_far": "The first target was nearly reached: if this repeats for the setup, a closer first target would have paid.",
        "quick_stop": "A stop within two candles means the rejection candle did not hold: watch this setup in this hour.",
        "no_follow_through": "No move either way: this hour may be too quiet for the setup.",
    }
    lessons = [learned[k] for k in tags if k in learned]
    if not lessons:
        lessons = ["Worked as the rules expect." if res in ("tp1", "tp2", "tp3") else "One result says little: it counts toward the group scores."]
    return {"tags": tags, "went_well": " ".join(well) or None, "went_wrong": " ".join(wrong) or None,
            "learned": " ".join(lessons), "lesson_by": "rules", "lesson_at": datetime.now(timezone.utc)}


GROUPS = ("setup", "timeframe", "session", "ist_block", "confidence", "with_trend")


def scores(trades: list[dict]) -> dict:
    """Group results from closed paper trades: count, win rate, dollars and average R after the spread."""
    out: dict = {}
    for g in GROUPS:
        rows: dict = {}
        for t in trades:
            ctx = t.get("context") or {}
            key = t.get(g) if g in ("setup", "timeframe") else ctx.get(g)
            k = str(key)
            s = rows.setdefault(k, {"n": 0, "wins": 0, "pnl": 0.0, "r": 0.0})
            s["n"] += 1
            s["wins"] += float(t["pnl_usd"]) > 0
            s["pnl"] += float(t["pnl_usd"])
            s["r"] += float(t["pnl_usd"]) / float(t["risk_usd"]) if float(t["risk_usd"]) else 0
        out[g] = {k: {"n": v["n"], "win": round(v["wins"] / v["n"], 3), "pnl": round(v["pnl"], 2), "r": round(v["r"] / v["n"], 3)}
                  for k, v in rows.items()}
    return out


def blocked(rules: dict | None, sig: dict, ctx: dict, now: datetime) -> str | None:
    """The learned rule that holds this signal back, if any. Rules: {"block": [{"setup", "timeframe", "side",
    "session", "from", "to", "against_trend", "why"}, ...]}; every field given must match."""
    for b in (rules or {}).get("block", []) or []:
        if b.get("setup") and b["setup"] != sig["setup"]:
            continue
        if b.get("timeframe") and b["timeframe"] != sig.get("timeframe", "5min"):
            continue
        if b.get("side") and b["side"] != sig["side"]:
            continue
        if b.get("session") and b["session"] not in (ctx.get("session") or ""):
            continue
        if b.get("against_trend") and ctx.get("with_trend", True):
            continue
        if b.get("from") and b.get("to") and not gold.in_window(now, {"on": True, "from": b["from"], "to": b["to"]}):
            continue
        return b.get("why") or "a learned rule"
    return None
