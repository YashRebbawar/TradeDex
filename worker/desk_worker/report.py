"""The weekly report, as the Saturday email carries it.

A line-for-line port of src/lib/weekly.ts (weeklyReport and what it uses). Both are
tested against tests/fixtures/weekly.json, so the email and the Review page agree.
Trades are plain dicts with the app's field names (camelCase).
"""

from __future__ import annotations

import math
import re
from datetime import date, datetime, timedelta

GATE_REVIEWED = 40
GATE_DAYS = 30


def r2(x: float) -> float:
    """JS Math.round on cents: floor(x + 0.5), for negatives too."""
    return math.floor(x * 100 + 0.5) / 100


def r4(x: float) -> float:
    return math.floor(x * 10000 + 0.5) / 10000


def _closed(t: dict) -> bool:
    return t["exitedAt"] is not None


def _by_entry(trades: list[dict]) -> list[dict]:
    return sorted(trades, key=lambda t: (t["enteredAt"], t["id"]))


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


# ---------------------------------------------------------------- rule breaks

GROUP_ORDER = ["no-stop", "limits", "late-exit", "other"]

KINDS = [
    ("no-stop", "No stop set", "no-stop", re.compile(r"^No stop set")),
    ("unapproved", "Entry without an approved ticket", "limits", re.compile(r"^Entry without an approved ticket")),
    ("max-loss", "Risked more than the max loss per trade", "limits", re.compile(r"^Risked \$")),
    ("entry-window", "Entered outside the entry window", "limits", re.compile(r"^Entered outside the entry window")),
    ("trades-per-day", "Over the trades-per-day limit", "limits", re.compile(r"^Trade \d+ of the day")),
    ("past-flat-by", "Held past the flat-by time", "late-exit", re.compile(r"^Held past the flat-by time")),
    ("overnight", "Held overnight", "late-exit", re.compile(r"^Held overnight")),
    ("below-stop", "Exit below the stop", "late-exit", re.compile(r"^Exit below the stop")),
]


def break_kind(reason: str) -> dict:
    for kind, label, group, test in KINDS:
        if test.search(reason):
            return {"kind": kind, "label": label, "group": group}
    return {"kind": "other", "label": reason, "group": "other"}


def break_counts(trades: list[dict]) -> list[dict]:
    rows: dict[str, dict] = {}
    for t in _by_entry(trades):
        kinds: dict[str, dict] = {}
        for r in t["ruleBreaks"]:
            k = break_kind(r)
            kinds[r if k["kind"] == "other" else k["kind"]] = k
        for key, k in kinds.items():
            row = rows.setdefault(key, {**k, "count": 0})
            row["count"] += 1
    ordered = sorted(rows.values(), key=lambda r: (GROUP_ORDER.index(r["group"]), -r["count"], r["label"].casefold()))
    return [{"kind": r["kind"], "label": r["label"], "count": r["count"]} for r in ordered]


# ---------------------------------------------------------------- replay vs real

def replay_vs_real(trades: list[dict], replays: dict[str, dict]) -> dict:
    rows = []
    for t in _by_entry(trades):
        if not (_closed(t) and t["resultR"] is not None and t["planId"] and t["planId"] in replays):
            continue
        o = replays[t["planId"]]
        outcome = "target" if t["exitReason"] == "target" else "stop" if t["exitReason"] == "stop" else "neither"
        rows.append({**o, "outcome": outcome, "r": t["resultR"]})
    n = len(rows)

    def total(f) -> float:
        s = 0.0
        for x in rows:
            s += f(x)
        return s

    return {
        "trades": n,
        "expectedTarget": r2(total(lambda x: x["pTarget"])),
        "actualTarget": sum(1 for x in rows if x["outcome"] == "target"),
        "expectedStop": r2(total(lambda x: x["pStop"])),
        "actualStop": sum(1 for x in rows if x["outcome"] == "stop"),
        "expectedNeither": r2(total(lambda x: x["pNeither"])),
        "actualNeither": sum(1 for x in rows if x["outcome"] == "neither"),
        "predictedAvgR": r2(total(lambda x: x["avgR"]) / n) if n else None,
        "actualAvgR": r2(total(lambda x: x["r"]) / n) if n else None,
        "brier": r4(total(lambda x: (x["pTarget"] - (1 if x["outcome"] == "target" else 0)) ** 2) / n) if n else None,
    }


# ---------------------------------------------------------------- the live gate

def live_gate(trades: list[dict], now: datetime) -> dict:
    paper = [t for t in trades if t["paper"] and _closed(t) and t["resultR"] is not None]
    mean = None
    if paper:
        s = 0.0
        for t in paper:
            s += t["resultR"]
        mean = s / len(paper)
    first_exit = min((t["exitedAt"] for t in paper), default=None)
    month_ok = first_exit is not None and _parse(first_exit) <= now - timedelta(days=GATE_DAYS)
    reviewed = sum(1 for t in paper if t["reviewedAt"] is not None)
    return {
        "closed": len(paper),
        "reviewed": reviewed,
        "avgR": None if mean is None else r2(mean),
        "firstExit": first_exit,
        "monthOk": month_ok,
        "passed": reviewed >= GATE_REVIEWED and mean is not None and mean > 0 and month_ok,
    }


# ---------------------------------------------------------------- the weekly report

def _mode_summary(mode: str, ts: list[dict]) -> dict:
    measured = [t for t in ts if t["resultR"] is not None]
    total = 0.0
    for t in measured:
        total += t["resultR"]
    best = worst = None
    for t in measured:
        if best is None or t["resultR"] > best["resultR"]:
            best = t
        if worst is None or t["resultR"] < worst["resultR"]:
            worst = t
    usd = 0.0
    for t in ts:
        usd += t["resultUsd"] or 0
    wins = sum(1 for t in ts if (t["resultUsd"] or 0) > 0)
    by_setup = []
    for setup in sorted({t["setup"] for t in ts}):
        s = [t for t in ts if t["setup"] == setup]
        sr = [t["resultR"] for t in s if t["resultR"] is not None]
        st = 0.0
        for r in sr:
            st += r
        by_setup.append({"setup": setup, "trades": len(s), "avgR": r2(st / len(sr)) if sr else None, "totalR": r2(st)})
    pick = lambda t: {"symbol": t["symbol"], "date": t["date"], "r": t["resultR"]} if t else None  # noqa: E731
    return {
        "mode": mode,
        "trades": len(ts),
        "measured": len(measured),
        "wins": wins,
        "losses": sum(1 for t in ts if (t["resultUsd"] or 0) < 0),
        "winRate": r4(wins / len(ts)) if ts else None,
        "avgR": r2(total / len(measured)) if measured else None,
        "totalR": r2(total),
        "totalUsd": r2(usd),
        "best": pick(best),
        "worst": pick(worst),
        "bySetup": by_setup,
    }


def weekly_report(trades: list[dict], replays: dict[str, dict], monday: str, as_of: datetime) -> dict:
    week_end = (date.fromisoformat(monday) + timedelta(days=4)).isoformat()
    week = [t for t in _by_entry(trades) if monday <= t["date"] <= week_end and _closed(t)]
    modes = [_mode_summary(m, [t for t in week if t["paper"] == (m == "paper")]) for m in ("paper", "live")]
    modes = [m for m in modes if m["mode"] == "paper" or m["trades"] > 0]
    return {
        "weekStart": monday,
        "weekEnd": week_end,
        "modes": modes,
        "ruleBreaks": break_counts(week),
        "tradesWithBreaks": sum(1 for t in week if t["ruleBreaks"]),
        "replay": replay_vs_real(week, replays),
        "reviewed": {
            "thisWeek": sum(1 for t in week if t["reviewedAt"] is not None),
            "unreviewed": sum(1 for t in week if t["reviewedAt"] is None),
        },
        "gate": live_gate([t for t in trades if t["exitedAt"] is None or _parse(t["exitedAt"]) <= as_of], as_of),
    }


# ---------------------------------------------------------------- the email

def _r(x: float | None) -> str:
    if x is None:
        return "—"
    s = f"{abs(x):.2f}R"
    return f"−{s}" if x < 0 else f"+{s}" if x > 0 else s


def _usd(x: float) -> str:
    s = f"${abs(x):,.2f}"
    return f"−{s}" if x < 0 else f"+{s}" if x > 0 else s


def email_text(r: dict, app_url: str = "") -> tuple[str, str]:
    """Subject and plain-text body. Losses are shown as plainly as wins; no projections."""
    paper = r["modes"][0]
    total = sum(m["trades"] for m in r["modes"])
    subject = f"Week of {r['weekStart']}: {total} trades, {_r(paper['totalR'])} paper"
    lines = [f"Weekly report, {r['weekStart']} to {r['weekEnd']} (New York trading days)", ""]
    if total == 0:
        lines.append("No closed trades this week.")
    for m in r["modes"]:
        if total == 0:
            break
        lines += [
            m["mode"].upper(),
            f"  Closed trades: {m['trades']} ({m['wins']} won, {m['losses']} lost)",
            f"  Win rate: {'—' if m['winRate'] is None else f'{round(m['winRate'] * 100)}%'}",
            f"  Average: {_r(m['avgR'])}   Total: {_r(m['totalR'])} ({_usd(m['totalUsd'])})",
        ]
        if m["measured"] < m["trades"]:
            lines.append(f"  {m['trades'] - m['measured']} without a stop, so without a result in R")
        if m["best"]:
            lines.append(f"  Best: {m['best']['symbol']} {_r(m['best']['r'])}   Worst: {m['worst']['symbol']} {_r(m['worst']['r'])}")
        for s in m["bySetup"]:
            lines.append(f"    {s['setup']}: {s['trades']} trades, average {_r(s['avgR'])}, total {_r(s['totalR'])}")
        lines.append("")
    if total:
        lines.append(f"Rule breaks: {r['tradesWithBreaks']} of {total} trades")
        for b in r["ruleBreaks"]:
            lines.append(f"  {b['label']} x{b['count']}")
        rp = r["replay"]
        if rp["trades"]:
            lines.append(
                f"Replay odds said {rp['expectedTarget']:.1f} targets and {rp['expectedStop']:.1f} stops in {rp['trades']} trades;"
                f" it was {rp['actualTarget']} and {rp['actualStop']}. (A simulation, not a prediction.)"
            )
        lines.append(f"Reviewed {r['reviewed']['thisWeek']} of {total} this week.")
    g = r["gate"]
    lines += [
        "",
        f"Live gate: {g['reviewed']} of {GATE_REVIEWED} paper trades reviewed, average {_r(g['avgR'])} over {g['closed']},"
        f" {'a month of paper results' if g['monthOk'] else 'under a month of paper results'}: {'passed' if g['passed'] else 'locked'}.",
    ]
    if app_url:
        lines += ["", f"{app_url.rstrip('/')}/review?week={r['weekStart']}"]
    lines += ["", "Not financial advice."]
    return subject, "\n".join(lines) + "\n"


def report_due(now: datetime, last: date | None, tz) -> str | None:
    """The Monday of the week to report, from Saturday 08:00 in `tz` (IST) until it is sent; else None."""
    local = now.astimezone(tz)
    # Saturday or Sunday after 08:00 Saturday: the week that just ended.
    if local.weekday() == 5 and local.hour >= 8 or local.weekday() == 6:
        monday = local.date() - timedelta(days=local.weekday())
        if last is None or last < monday:
            return monday.isoformat()
    return None
