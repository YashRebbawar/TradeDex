"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const SCRIPT = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
const FRAMES = { "5m": "5", "15m": "15", "1h": "60", "4h": "240" };
const MARKET = {
  btc: { symbol: "COINBASE:BTCUSD", name: "Bitcoin", about: "Bitcoin in US dollars on Coinbase.", href: "https://www.tradingview.com/symbols/BTCUSD/?exchange=COINBASE" },
  gold: { symbol: "OANDA:XAUUSD", name: "gold", about: "Spot gold in US dollars, OANDA's price.", href: "https://www.tradingview.com/symbols/XAUUSD/?exchange=OANDA" },
};

const watchTheme = (cb: () => void) => {
  const o = new MutationObserver(cb);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => o.disconnect();
};
const readTheme = () => (document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");

/** TradingView's own live chart, on the timeframe picked above it. */
export function TradingViewChart({ market }: { market: keyof typeof MARKET }) {
  const { symbol, name, about, href } = MARKET[market];
  const [tf, setTf] = useState<keyof typeof FRAMES>("5m");
  const [failed, setFailed] = useState(false);
  const theme = useSyncExternalStore(watchTheme, readTheme, () => null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el || !theme) return;
    // A tick later, so a chart replaced straight away never starts loading.
    const t = setTimeout(() => {
      const holder = document.createElement("div");
      holder.className = "tradingview-widget-container__widget";
      holder.style.height = "100%";
      const script = document.createElement("script");
      script.src = SCRIPT;
      script.async = true;
      script.onload = () => setFailed(false);
      script.onerror = () => setFailed(true);
      script.textContent = JSON.stringify({
        autosize: true, symbol, interval: FRAMES[tf], timezone: "Asia/Kolkata", theme, style: "1", locale: "en",
        allow_symbol_change: false, hide_side_toolbar: true, calendar: false, support_host: "https://www.tradingview.com",
      });
      el.replaceChildren(holder, script);
    }, 0);
    return () => {
      clearTimeout(t);
      el.replaceChildren();
    };
  }, [tf, theme, symbol]);

  return (
    <section className="glass rounded-2xl p-3 sm:p-5" aria-label={`Live ${name} chart`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="section-label">Live chart</h2>
        <div role="group" aria-label="Chart timeframe" className="flex gap-1 rounded-full bg-panel-2 p-1">
          {(Object.keys(FRAMES) as (keyof typeof FRAMES)[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={tf === k}
              onClick={() => setTf(k)}
              className={`rounded-full px-3 py-1.5 text-xs transition-colors ${tf === k ? "bg-accent/15 font-medium text-ink ring-1 ring-accent/40" : "text-muted hover:text-ink"}`}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
      <div className="relative h-[380px] overflow-hidden rounded-xl bg-panel-2/60 md:h-[520px]">
        <div ref={box} className="tradingview-widget-container h-full" />
        {failed && (
          <p role="alert" className="absolute inset-0 grid place-content-center p-6 text-center text-sm text-muted">
            The TradingView chart could not load. An ad blocker or the network may be stopping it. The signals below still work.
          </p>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        {about}{" "}
        <a href={href} target="_blank" rel="noopener nofollow" className="text-accent">
          Chart by TradingView
        </a>
      </p>
    </section>
  );
}
