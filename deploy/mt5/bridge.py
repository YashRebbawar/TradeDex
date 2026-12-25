"""MT5 bridge: runs under Wine with Windows Python next to the MetaTrader 5 terminal, and lets the Linux
worker use the terminal through a small JSON API on 127.0.0.1.

DEMO ONLY. Every call that trades checks the logged-in account and refuses unless MT5 says it is a demo
account (ACCOUNT_TRADE_MODE_DEMO). The worker checks the same thing; this is the second lock.

Only the calls listed in OPS exist. Each request carries the token from MT5_BRIDGE_TOKEN_FILE. The login
comes from MT5_LOGIN, MT5_PASSWORD and MT5_SERVER; nothing is logged that holds them.

Standard library and the MetaTrader5 package only: it runs on a bare Windows Python.
"""

from __future__ import annotations

import hmac
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import MetaTrader5 as mt5

HOST, PORT = "127.0.0.1", int(os.environ.get("MT5_BRIDGE_PORT", "18812"))
TERMINAL = os.environ.get("MT5_TERMINAL", r"C:\Program Files\MetaTrader 5\terminal64.exe")
MAGIC = 771177  # marks the desk's own orders
MATCHES = ("XAUUSD", "BTCUSD")
TIMEFRAMES = {"5min": mt5.TIMEFRAME_M5, "15min": mt5.TIMEFRAME_M15, "1h": mt5.TIMEFRAME_H1, "4h": mt5.TIMEFRAME_H4, "1day": mt5.TIMEFRAME_D1}
LOCK = threading.Lock()  # the MetaTrader5 package is not thread-safe


def _token() -> str:
    path = os.environ["MT5_BRIDGE_TOKEN_FILE"]
    with open(path, encoding="utf-8") as f:
        return f.read().strip()


TOKEN = _token()


def connect() -> None:
    """Starts the terminal (if needed) and logs in; raises with MT5's own reason when it cannot. Called before every
    operation: nothing runs while the terminal is on any account but MT5_LOGIN."""
    want = int(os.environ["MT5_LOGIN"])
    a = mt5.account_info() if mt5.terminal_info() is not None else None
    if a is not None and a.login == want:
        return
    mt5.shutdown()
    # The service starts the terminal already logged in; attach to it, and log in again only if it is not.
    if not mt5.initialize(path=TERMINAL, timeout=60000):
        code, text = mt5.last_error()
        raise RuntimeError(f"MT5 terminal not reachable ({code}): {text}")
    a = mt5.account_info()
    if a is None or a.login != want:
        if not mt5.login(want, password=os.environ["MT5_PASSWORD"], server=os.environ["MT5_SERVER"], timeout=60000):
            code, text = mt5.last_error()
            raise RuntimeError(f"MT5 login failed ({code}): {text}")
        a = mt5.account_info()
        if a is None or a.login != want:
            raise RuntimeError("MT5 is signed in to another account")


def _is_demo() -> bool:
    a = mt5.account_info()
    return a is not None and a.trade_mode == mt5.ACCOUNT_TRADE_MODE_DEMO


def _demo_only() -> None:
    if not _is_demo():
        raise PermissionError("not a demo account: the desk only trades MT5 demo accounts")


def _filling(info) -> int:
    fm = info.filling_mode
    if fm & 1:
        return mt5.ORDER_FILLING_FOK
    if fm & 2:
        return mt5.ORDER_FILLING_IOC
    return mt5.ORDER_FILLING_RETURN


def _send(req: dict) -> dict:
    r = mt5.order_send(req)
    if r is None:
        code, text = mt5.last_error()
        return {"ok": False, "retcode": code, "comment": text}
    return {"ok": r.retcode == mt5.TRADE_RETCODE_DONE, "retcode": r.retcode, "comment": r.comment,
            "order": r.order, "deal": r.deal, "price": r.price, "volume": r.volume}


def op_status(_a: dict) -> dict:
    a = mt5.account_info()
    t = mt5.terminal_info()
    return {"login": a.login, "server": a.server, "company": a.company, "name": a.name, "currency": a.currency,
            "demo": a.trade_mode == mt5.ACCOUNT_TRADE_MODE_DEMO, "trade_mode": a.trade_mode, "leverage": a.leverage,
            "balance": a.balance, "equity": a.equity, "margin_free": a.margin_free,
            "trade_allowed": bool(t and t.trade_allowed and a.trade_allowed), "connected": bool(t and t.connected)}


def op_symbol(a: dict) -> dict:
    """A symbol on this account by the start of its name, gold unless `match` says otherwise (names differ:
    XAUUSD, XAUUSDm, XAUUSD.r ...), with its tick."""
    name, match = a.get("name"), a.get("match") or "XAUUSD"
    if match not in MATCHES:
        raise ValueError("not a market the desk trades")
    if not name:
        names = sorted((s.name for s in (mt5.symbols_get(group=f"*{match}*") or [])), key=len)
        if not names:
            raise LookupError(f"no {match} symbol on this account")
        name = names[0]
    if not mt5.symbol_select(name, True):
        raise LookupError(f"cannot select {name}")
    info, tick = mt5.symbol_info(name), mt5.symbol_info_tick(name)
    if info is None or tick is None:
        raise LookupError(f"no price for {name}")
    return {"name": name, "digits": info.digits, "point": info.point, "stops_level": info.trade_stops_level,
            "volume_min": info.volume_min, "volume_step": info.volume_step, "contract_size": info.trade_contract_size,
            "trade_mode": info.trade_mode, "bid": tick.bid, "ask": tick.ask, "time": tick.time}


def op_candles(a: dict) -> dict:
    """The latest `count` candles, oldest first, the last one still forming. Times are the broker's clock;
    `tick` is its latest tick time, so the caller can tell the clock's offset from UTC."""
    tf = TIMEFRAMES[a["timeframe"]]
    name = op_symbol({"match": a.get("match")})["name"]
    rows = mt5.copy_rates_from_pos(name, tf, 0, min(int(a.get("count", 400)), 5000))
    if rows is None or len(rows) == 0:
        code, text = mt5.last_error()
        raise LookupError(f"no candles for {name} ({code}): {text}")
    return {"name": name, "tick": mt5.symbol_info_tick(name).time,
            "candles": [[int(r["time"]), float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"])] for r in rows]}


def op_open(a: dict) -> dict:
    _demo_only()
    name, side = a["symbol"], a["side"]
    info, tick = mt5.symbol_info(name), mt5.symbol_info_tick(name)
    buy = side == "buy"
    req = {"action": mt5.TRADE_ACTION_DEAL, "symbol": name, "volume": float(a["volume"]),
           "type": mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL, "price": tick.ask if buy else tick.bid,
           "sl": round(float(a["sl"]), info.digits), "tp": round(float(a["tp"]), info.digits), "deviation": int(a.get("deviation", 30)),
           "magic": MAGIC, "comment": str(a.get("comment", "desk"))[:31], "type_time": mt5.ORDER_TIME_GTC,
           "type_filling": _filling(info)}
    out = _send(req)
    out["bid"], out["ask"] = tick.bid, tick.ask
    return out


def op_modify(a: dict) -> dict:
    _demo_only()
    p = (mt5.positions_get(ticket=int(a["ticket"])) or [None])[0]
    if p is None:
        return {"ok": False, "comment": "position not open"}
    info = mt5.symbol_info(p.symbol)
    return _send({"action": mt5.TRADE_ACTION_SLTP, "symbol": p.symbol, "position": p.ticket,
                  "sl": round(float(a["sl"]), info.digits), "tp": round(float(a.get("tp", p.tp)), info.digits)})


def op_close(a: dict) -> dict:
    _demo_only()
    p = (mt5.positions_get(ticket=int(a["ticket"])) or [None])[0]
    if p is None:
        return {"ok": True, "comment": "already closed"}
    info, tick = mt5.symbol_info(p.symbol), mt5.symbol_info_tick(p.symbol)
    buy = p.type == mt5.POSITION_TYPE_BUY
    return _send({"action": mt5.TRADE_ACTION_DEAL, "symbol": p.symbol, "volume": p.volume, "position": p.ticket,
                  "type": mt5.ORDER_TYPE_SELL if buy else mt5.ORDER_TYPE_BUY, "price": tick.bid if buy else tick.ask,
                  "deviation": 50, "magic": MAGIC, "comment": str(a.get("comment", "desk close"))[:31],
                  "type_time": mt5.ORDER_TIME_GTC, "type_filling": _filling(info)})


def op_positions(_a: dict) -> dict:
    rows = [p for p in (mt5.positions_get() or []) if p.magic == MAGIC]
    return {"positions": [{"ticket": p.ticket, "symbol": p.symbol, "side": "buy" if p.type == 0 else "sell",
                           "volume": p.volume, "price_open": p.price_open, "sl": p.sl, "tp": p.tp,
                           "price_current": p.price_current, "profit": p.profit, "swap": p.swap, "time": p.time}
                          for p in rows]}


def op_deals(a: dict) -> dict:
    """Every deal of one position: the fill in, the fill out, and its profit, swap and commission."""
    rows = mt5.history_deals_get(position=int(a["ticket"])) or []
    return {"deals": [{"ticket": d.ticket, "time": d.time, "entry": d.entry, "price": d.price, "volume": d.volume,
                       "profit": d.profit, "swap": d.swap, "commission": d.commission, "fee": getattr(d, "fee", 0.0),
                       "reason": d.reason, "comment": d.comment} for d in rows]}


OPS = {"status": op_status, "symbol": op_symbol, "open": op_open, "modify": op_modify, "close": op_close,
       "positions": op_positions, "deals": op_deals, "candles": op_candles}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args) -> None:
        pass

    def do_POST(self) -> None:
        if not hmac.compare_digest(self.headers.get("X-Token", ""), TOKEN):
            return self._reply(403, {"error": "bad token"})
        op = OPS.get(self.path.strip("/"))
        if op is None:
            return self._reply(404, {"error": "no such call"})
        try:
            n = int(self.headers.get("Content-Length") or 0)
            args = json.loads(self.rfile.read(n) or b"{}")
            with LOCK:
                connect()
                out = op(args)
            self._reply(200, out)
        except PermissionError as e:
            self._reply(403, {"error": str(e)})
        except Exception as e:  # MT5's own message, never the login
            self._reply(500, {"error": f"{type(e).__name__}: {e}"[:300]})

    def _reply(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main() -> int:
    for _ in range(10):
        try:
            with LOCK:
                connect()
            break
        except Exception as e:
            print(f"waiting for MT5: {e}", flush=True)
            time.sleep(30)
    else:
        return 1
    with LOCK:
        s = op_status({})
    print(f"MT5 ready: {s['company']} {s['server']}, {'demo' if s['demo'] else 'NOT demo: trading refused'}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
