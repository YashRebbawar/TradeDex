"""The worker's half of the watchdog: problems it can see for itself.

The database's half (supabase/migrations/0007_watchdog.sql) notices when the worker itself stops.
Each check returns the incidents that should be open now; `apply` opens new ones (and notifies
once) and closes the ones that cleared. One open incident per kind, so one message per problem.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, time, timedelta
from decimal import Decimal

SYNC_STALE = timedelta(minutes=10)
MISMATCH_GRACE = timedelta(minutes=3)  # fills can land a minute or two after the position changes
FLAT_BY_GRACE = timedelta(minutes=2)

Key = tuple[bool, str]  # (paper, symbol)


@dataclass(frozen=True)
class Incident:
    kind: str
    severity: str  # "warn" | "critical"
    message: str
    detail: dict = field(default_factory=dict)


def sync_failing(now: datetime, last_sync: datetime | None, last_error: str | None) -> Incident | None:
    """The last sync failed and there has been no good one for 10 minutes."""
    if not last_error or (last_sync is not None and now - last_sync < SYNC_STALE):
        return None
    since = f"since {last_sync:%H:%M} UTC" if last_sync else "yet"
    return Incident("sync_failing", "critical", f"Fills have not synced {since}: {last_error[:200]}", {"error": last_error[:500]})


def _acct(paper: bool) -> str:
    return "paper" if paper else "live"


def position_gaps(desk: dict[Key, Decimal], broker: dict[Key, Decimal]) -> list[str]:
    """Where the broker's positions and the desk's open trades disagree, in plain words."""
    out = []
    for key in sorted(set(desk) | set(broker), key=lambda k: (not k[0], k[1])):
        d, b = desk.get(key, Decimal(0)), broker.get(key, Decimal(0))
        if d == b:
            continue
        paper, sym = key
        if d == 0:
            out.append(f"{sym} ({_acct(paper)}): the broker holds {b:g} shares the desk has no trade for")
        elif b == 0:
            out.append(f"{sym} ({_acct(paper)}): the desk shows {d:g} shares open but the broker holds none")
        else:
            out.append(f"{sym} ({_acct(paper)}): the desk shows {d:g} shares, the broker holds {b:g}")
    return out


@dataclass
class MismatchTracker:
    """Opens a mismatch incident only once the same gap has lasted MISMATCH_GRACE."""

    first_seen: datetime | None = None
    last_gaps: tuple[str, ...] = ()

    def check(self, now: datetime, gaps: list[str]) -> Incident | None:
        if not gaps:
            self.first_seen, self.last_gaps = None, ()
            return None
        if tuple(gaps) != self.last_gaps:
            self.first_seen, self.last_gaps = now, tuple(gaps)
        if now - (self.first_seen or now) < MISMATCH_GRACE:
            return None
        return Incident(
            "position_mismatch", "warn",
            "The broker and the desk disagree: " + "; ".join(gaps) + ". Check the Journal against your Alpaca account.",
            {"gaps": list(gaps)},
        )


def open_after_flat_by(now_ny: datetime, flat_by: time, close: time, positions: dict[Key, Decimal]) -> Incident | None:
    """A position still open after flat-by (or 10 minutes before an early close), on a trading day."""
    held = {k: q for k, q in positions.items() if q != 0}
    if not held:
        return None
    day = now_ny.date()
    tz = now_ny.tzinfo
    deadline = min(datetime.combine(day, flat_by, tz), datetime.combine(day, close, tz) - timedelta(minutes=10))
    closes = datetime.combine(day, close, tz)
    if not (deadline + FLAT_BY_GRACE <= now_ny < closes):
        return None
    left = int((closes - now_ny).total_seconds() // 60)
    names = ", ".join(f"{s} {q:g} ({_acct(p)})" for (p, s), q in sorted(held.items(), key=lambda kv: kv[0][1]))
    return Incident(
        "open_after_flat_by", "critical",
        f"Still open after flat-by ({deadline:%H:%M} New York), {left} min to the close: {names}. Flatten it on the Order desk.",
        {"positions": {f"{_acct(p)}:{s}": str(q) for (p, s), q in held.items()}, "minutes_to_close": left},
    )


def plan(found: list[Incident], open_kinds: set[str], watched: set[str]) -> tuple[list[Incident], set[str]]:
    """What to open and what to close: new incidents among `found`, and kinds in `watched` that cleared."""
    kinds = {i.kind for i in found}
    return [i for i in found if i.kind not in open_kinds], {k for k in open_kinds & watched if k not in kinds}
