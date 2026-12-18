"""A daily copy of your desk data, kept on the Sprite's disk (Supabase's free plan keeps no backups you can download)."""

from __future__ import annotations

import gzip
import json
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from uuid import UUID

KEEP = 14


def _plain(v: object) -> object:
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, (Decimal, UUID)):
        return str(v)
    return str(v)


def write_backup(rows: dict[str, list[dict]], folder: str | Path, day: date, keep: int = KEEP) -> tuple[Path, int]:
    """Writes desk-YYYY-MM-DD.json.gz and keeps only the newest `keep` copies. Returns the path and its size."""
    d = Path(folder)
    d.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = d / f"desk-{day.isoformat()}.json.gz"
    doc = {"format": "day-trading-desk-backup", "version": 1, "day": day.isoformat(), "tables": rows}
    tmp = path.with_suffix(".tmp")
    with gzip.open(tmp, "wt", encoding="utf-8") as fh:
        json.dump(doc, fh, default=_plain)
    tmp.chmod(0o600)
    tmp.replace(path)
    for old in sorted(d.glob("desk-*.json.gz"))[:-keep]:
        old.unlink()
    return path, path.stat().st_size
