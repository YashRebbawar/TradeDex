"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { addAlertAction, deleteAlertAction, savePushAction } from "@/app/(desk)/desk-actions";
import type { Outcome } from "@/lib/desk/tickets";

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const toB64 = (buf: ArrayBuffer | null) =>
  buf ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : "";

export function PushToggle({ vapidKey, demo }: { vapidKey: string | null; demo: boolean }) {
  const [state, setState] = useState<"unknown" | "unsupported" | "on" | "off" | "denied">("unknown");
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    const look = async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setState("unsupported");
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      setState((await reg?.pushManager.getSubscription()) ? "on" : "off");
    };
    void look();
  }, []);

  function enable() {
    start(async () => {
      if (!vapidKey) return setMsg("Push is not set up on the server (no VAPID key).");
      const reg = await navigator.serviceWorker.register("/sw.js");
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setState("denied");
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidKey) });
      const r = await savePushAction({ endpoint: sub.endpoint, p256dh: toB64(sub.getKey("p256dh")), auth: toB64(sub.getKey("auth")) });
      setMsg(r.message);
      if (r.ok) setState("on");
    });
  }

  const text = {
    unknown: "Checking this browser…",
    unsupported: "This browser cannot get push alerts. On iPhone, add the desk to the Home Screen first.",
    denied: "Notifications are blocked for this site in the browser settings.",
    on: "This browser gets push alerts.",
    off: "This browser does not get push alerts yet.",
  }[state];

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm">{text}</p>
      {state === "off" && (
        <button onClick={enable} disabled={pending || demo} className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-bg disabled:opacity-50">
          {demo ? "Not in demo mode" : pending ? "Turning on…" : "Turn on push"}
        </button>
      )}
      {msg && <p role="status" className="w-full text-xs text-muted">{msg}</p>}
    </div>
  );
}

export function AddAlertForm() {
  const [type, setType] = useState("above");
  const [state, action, pending] = useActionState<Outcome | null, FormData>(addAlertAction, null);
  const needsSymbol = ["above", "below", "pct-move"].includes(type);
  return (
    <form action={action} className="grid grid-cols-2 gap-3 sm:grid-cols-6">
      <label className="grid gap-1 text-xs text-muted sm:col-span-2">
        Rule
        <select name="type" value={type} onChange={(e) => setType(e.target.value)} className="text-sm">
          <option value="above">Price above</option>
          <option value="below">Price below</option>
          <option value="pct-move">% move from yesterday</option>
          <option value="time">Time of day (ET)</option>
          <option value="opening-bell">Opening bell</option>
        </select>
      </label>
      {needsSymbol && (
        <label className="grid gap-1 text-xs text-muted">
          Symbol
          <input name="symbol" required autoCapitalize="characters" className="text-sm uppercase" />
        </label>
      )}
      {(type === "above" || type === "below") && (
        <label className="grid gap-1 text-xs text-muted">
          Price
          <input name="level" type="number" step="0.01" min="0" required className="num text-sm" />
        </label>
      )}
      {type === "pct-move" && (
        <label className="grid gap-1 text-xs text-muted">
          Percent
          <input name="pct" type="number" step="0.1" min="0" defaultValue="3" required className="num text-sm" />
        </label>
      )}
      {type === "time" && (
        <label className="grid gap-1 text-xs text-muted">
          Time
          <input name="time" type="time" required className="num text-sm" />
        </label>
      )}
      <label className="grid gap-1 text-xs text-muted">
        By
        <select name="channel" className="text-sm">
          <option value="push">Push</option>
          <option value="email">Email</option>
        </select>
      </label>
      <div className="col-span-2 flex items-end gap-3 sm:col-span-6">
        <button disabled={pending} className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-bg disabled:opacity-50">
          {pending ? "Adding…" : "Add alert"}
        </button>
        {state && <span role="status" className={`text-sm ${state.ok ? "text-gain" : "text-loss"}`}>{state.message}</span>}
      </div>
    </form>
  );
}

export function DeleteAlert({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      onClick={() => start(async () => void (await deleteAlertAction(id)))}
      disabled={pending}
      className="text-xs text-muted hover:text-loss disabled:opacity-50"
    >
      {pending ? "…" : "Delete"}
    </button>
  );
}
