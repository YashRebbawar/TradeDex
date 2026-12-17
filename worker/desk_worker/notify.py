"""Delivery: web push to every subscribed browser, email as backup (Resend)."""

from __future__ import annotations

import json
import logging

import requests

log = logging.getLogger("desk_worker.notify")


class Notifier:
    def __init__(self, vapid_private_key: str | None, vapid_subject: str | None, resend_key: str | None, email_from: str | None):
        self.vapid_private_key = vapid_private_key
        self.vapid_subject = vapid_subject or "mailto:alerts@example.invalid"
        self.resend_key = resend_key
        self.email_from = email_from

    def push(self, subs: list[dict], title: str, body: str, tag: str, url: str = "/") -> tuple[int, list[str]]:
        """Returns (delivered, endpoints that are gone and should be removed)."""
        if not self.vapid_private_key or not subs:
            return 0, []
        from pywebpush import WebPushException, webpush

        sent, gone = 0, []
        payload = json.dumps({"title": title, "body": body, "tag": tag, "url": url})
        for s in subs:
            try:
                webpush(
                    subscription_info={"endpoint": s["endpoint"], "keys": {"p256dh": s["p256dh"], "auth": s["auth"]}},
                    data=payload,
                    vapid_private_key=self.vapid_private_key,
                    vapid_claims={"sub": self.vapid_subject},
                    ttl=600,
                )
                sent += 1
            except WebPushException as e:
                status = getattr(e.response, "status_code", None)
                if status in (404, 410):
                    gone.append(s["endpoint"])
                log.warning("push failed (%s)", status)
        return sent, gone

    def email(self, to: str, subject: str, body: str) -> bool:
        if not (self.resend_key and self.email_from and to):
            return False
        r = requests.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {self.resend_key}"},
            json={"from": self.email_from, "to": [to], "subject": subject, "text": body},
            timeout=15,
        )
        if not r.ok:
            log.warning("email failed (%s)", r.status_code)
        return r.ok
