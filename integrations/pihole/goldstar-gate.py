#!/usr/bin/env python3
"""goldstar-gate: switch Goldstar's Pi-hole groups on and off.

Runs on the Pi-hole host from a systemd timer. Each run works out whether the
`gs-bedtime` and `gs-adult` groups should be blocking right now, updates
gravity.db if that changed, and flushes Pi-hole's DNS cache so it takes effect.

Bedtime blocks on nights before a weekday, except nights before a public
holiday (fetched from date.nager.at and cached) or a listed day off.

Overrides (Goldstar, or a human) go in /etc/goldstar-gate/override.json:
  {"bedtime": "auto" | "block" | "allow", "adult": "block" | "allow",
   "expires": "2026-11-12T06:00"}   # optional, local time; ignored after it
"""
import datetime as dt
import json
import sqlite3
import subprocess
import sys
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

CONFIG    = Path("/etc/goldstar-gate/config.json")
OVERRIDE  = Path("/etc/goldstar-gate/override.json")
CACHE_DIR = Path("/var/lib/goldstar-gate")
GRAVITY   = "/etc/pihole/gravity.db"

DEFAULTS = {
    "timezone":        "America/Vancouver",
    "bedtime_start":   "00:00",
    "bedtime_end":     "06:00",
    "holiday_country": "CA",
    "holiday_region":  "CA-BC",
    "extra_days_off":  [],          # ["2026-12-26", ...] — mornings with no bedtime the night before
}

HOLIDAY_MAX_AGE = dt.timedelta(days=30)


def log(msg: str) -> None:
    print(msg, flush=True)


def load_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as err:
        log(f"warning: can't read {path}: {err}")
        return {}


def parse_hhmm(s: str) -> dt.time:
    h, m = s.split(":")
    return dt.time(int(h), int(m))


# ── Holidays ──────────────────────────────────────────────────────────────────

def holidays(year: int, country: str, region: str) -> set[dt.date]:
    """Public holidays for the year (national + region), cached on disk."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache = CACHE_DIR / f"holidays-{country}-{year}.json"
    fresh = cache.exists() and dt.datetime.now().timestamp() - cache.stat().st_mtime < HOLIDAY_MAX_AGE.total_seconds()
    if not fresh:
        try:
            url = f"https://date.nager.at/api/v3/PublicHolidays/{year}/{country}"
            with urllib.request.urlopen(url, timeout=10) as res:
                cache.write_bytes(res.read())
        except OSError as err:
            log(f"warning: holiday fetch failed ({err}); using {'stale cache' if cache.exists() else 'no holidays'}")
    if not cache.exists():
        return set()
    days = set()
    for h in json.loads(cache.read_text()):
        if h.get("global") or region in (h.get("counties") or []):
            days.add(dt.date.fromisoformat(h["date"]))
    return days


# ── Decisions ─────────────────────────────────────────────────────────────────

def bedtime_due(now: dt.datetime, cfg: dict) -> tuple[bool, str]:
    start, end, t = parse_hhmm(cfg["bedtime_start"]), parse_hhmm(cfg["bedtime_end"]), now.time()
    if start <= end:                      # e.g. 00:00–06:00, all after midnight
        if not (start <= t < end):
            return False, "outside bedtime hours"
        morning = now.date()
    else:                                 # e.g. 23:00–06:00, crosses midnight
        if end <= t < start:
            return False, "outside bedtime hours"
        morning = now.date() if t < end else now.date() + dt.timedelta(days=1)

    if morning.weekday() >= 5:
        return False, "weekend morning"
    days_off = holidays(morning.year, cfg["holiday_country"], cfg["holiday_region"])
    days_off |= {dt.date.fromisoformat(d) for d in cfg["extra_days_off"]}
    if morning in days_off:
        return False, f"{morning} is a day off"
    return True, "weeknight bedtime"


def active_override(now: dt.datetime, tz: ZoneInfo) -> dict:
    o = load_json(OVERRIDE)
    if o.get("expires"):
        expires = dt.datetime.fromisoformat(o["expires"])
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=tz)
        if now >= expires:
            return {}
    return o


# ── Pi-hole ───────────────────────────────────────────────────────────────────

def set_groups(wanted: dict[str, bool]) -> list[str]:
    """Set group enabled flags; returns the names that changed."""
    changed = []
    with sqlite3.connect(GRAVITY, timeout=30) as db:
        for name, enabled in wanted.items():
            row = db.execute('SELECT enabled FROM "group" WHERE name = ?', (name,)).fetchone()
            if row is None:
                log(f"warning: group {name} doesn't exist — run setup.sh")
                continue
            if bool(row[0]) != enabled:
                db.execute('UPDATE "group" SET enabled = ? WHERE name = ?', (int(enabled), name))
                changed.append(name)
    return changed


def main() -> int:
    cfg = {**DEFAULTS, **load_json(CONFIG)}
    tz  = ZoneInfo(cfg["timezone"])
    now = dt.datetime.now(tz)
    o   = active_override(now, tz)

    bedtime, why = bedtime_due(now, cfg)
    if o.get("bedtime") in ("block", "allow"):
        bedtime, why = o["bedtime"] == "block", f"override ({o['bedtime']})"
    adult = o.get("adult", "block") != "allow"

    changed = set_groups({"gs-bedtime": bedtime, "gs-adult": adult})
    if changed:
        # reloaddns flushes the cache so already-resolved names stop working too
        subprocess.run(["pihole", "reloaddns"], check=True, capture_output=True)
        log(f"{now:%Y-%m-%d %H:%M} bedtime={'on' if bedtime else 'off'} ({why}), adult={'blocked' if adult else 'allowed'}; changed {', '.join(changed)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
