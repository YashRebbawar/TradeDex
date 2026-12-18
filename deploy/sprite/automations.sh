#!/usr/bin/env bash
# Wakes the Sprite when the worker has work. Services alone don't keep a Sprite awake (it sleeps 30 s after
# the last hold), so: a timed wake before the trading day, then the worker renews a short keep-awake hold
# each minute from 04:00 to 20:30 New York time, and lets the Sprite sleep after. Times are UTC.
set -euo pipefail
# Weekdays 07:55 UTC: before 04:00 ET in summer (08:00 UTC) and winter (09:00 UTC); held 2 h until the worker takes over.
sprite-env automation create trading-day --cron "55 7 * * 1-5" --wake --timeout 7200 2>/dev/null \
  || sprite-env automation update trading-day --cron "55 7 * * 1-5" --wake --timeout 7200
# Saturday 02:31 UTC (08:01 IST): the weekly report email; the worker holds it awake until the report is sent.
sprite-env automation create weekly-report --cron "31 2 * * 6" --wake --timeout 900 2>/dev/null \
  || sprite-env automation update weekly-report --cron "31 2 * * 6" --wake --timeout 900
sprite-env automation list
