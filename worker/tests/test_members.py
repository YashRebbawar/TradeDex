import importlib.util
import sys
import types
from pathlib import Path

import pytest

from desk_worker import members, mt5
from tests.test_mt5 import NOW


def test_push_goes_only_to_browser_push_services():
    assert members.push_ok("https://fcm.googleapis.com/fcm/send/abc")
    assert members.push_ok("https://updates.push.services.mozilla.com/wpush/v2/x")
    for bad in ("http://fcm.googleapis.com/x", "https://127.0.0.1:18812/open", "https://fcm.googleapis.com.evil.test/x",
                "https://evilpush.apple.com.test/", "https://fcm.googleapis.com:8443/x"):
        assert not members.push_ok(bad)


def test_a_password_that_could_add_a_line_to_the_start_file_is_refused():
    assert members.PASSWORD.fullmatch("Abc#123!")
    assert not members.PASSWORD.fullmatch("abc\r\nLogin=1") and not members.SERVER.fullmatch("Exness\nLogin=1")


def test_one_refusal_is_not_yet_a_wrong_password(tmp_path):
    t = members.Terminal.__new__(members.Terminal)
    t.log_file = tmp_path / "log"
    line = "waiting for MT5: MT5 login failed (-6): Terminal: Authorization failed\n"
    t.log_file.write_text(line * 2)
    assert not t.refused()
    t.log_file.write_text(line * 3)
    assert t.refused()


class _Db:
    def save_mt5_status(self, s): self.status = s
    def commit(self): pass


def test_nothing_is_done_on_another_account():
    calls = []

    class Bridge:
        def call(self, op, **_):
            calls.append(op)
            return {"login": 222, "demo": True, "connected": True}
    db = _Db()
    assert "another account" in mt5.run(db, Bridge(), NOW, login=111)
    assert calls == ["status"] and "another account" in db.status["error"]


@pytest.mark.parametrize("after_login, ok", [(111, True), (222, False)])
def test_the_bridge_works_only_on_its_own_account(monkeypatch, tmp_path, after_login, ok):
    state = {"login": 222}

    def login(want, **_):
        state["login"] = after_login
        return True
    fake = types.SimpleNamespace(TIMEFRAME_M5=5, TIMEFRAME_M15=15, TIMEFRAME_H1=60, TIMEFRAME_H4=240, TIMEFRAME_D1=1440,
                                 terminal_info=lambda: True, account_info=lambda: types.SimpleNamespace(login=state["login"]),
                                 shutdown=lambda: None, initialize=lambda **_: True, last_error=lambda: (0, ""), login=login)
    monkeypatch.setitem(sys.modules, "MetaTrader5", fake)
    (tmp_path / "t").write_text("x")
    for k, v in {"MT5_BRIDGE_TOKEN_FILE": str(tmp_path / "t"), "MT5_LOGIN": "111", "MT5_PASSWORD": "p", "MT5_SERVER": "s"}.items():
        monkeypatch.setenv(k, v)
    spec = importlib.util.spec_from_file_location("bridge", Path(__file__).parents[2] / "deploy/mt5/bridge.py")
    bridge = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bridge)
    if ok:
        bridge.connect()
        assert state["login"] == 111
    else:
        with pytest.raises(RuntimeError, match="another account"):
            bridge.connect()
