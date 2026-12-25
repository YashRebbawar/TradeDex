"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { IChartApi, IPriceLine, ISeriesApi, ISeriesMarkersPluginApi, SeriesMarker, Time, UTCTimestamp } from "lightweight-charts";
import { Panel } from "@/components/ui";
import { CHART_FRAMES, barAt, fitLevels, type Bar, type Candles, type ChartFrame, type ChartMarket } from "@/lib/mt5-candles";

export type ChartTrade = {
  id: string; side: "buy" | "sell"; frame: ChartFrame; open: boolean; lots: number;
  entry: number; stop: number | null; target: number | null; openedAt: string;
  closedAt: string | null; exit: number | null; profit: number | null;
};

const COUNT = 1000;
const EVERY_MS = 5_000;
const IST_SEC = 19_800; // the chart draws UTC, so times are moved to IST
const UNITS = { gold: 100, btc: 1 };
const MIN_BARS = 8; // the closest zoom
const FRAMES = Object.keys(CHART_FRAMES) as ChartFrame[];
const sec = (iso: string) => new Date(iso).getTime() / 1000;
const shown = (t: number) => (t + IST_SEC) as UTCTimestamp;
const money = (n: number) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toFixed(2)}`;
const px = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const look = () => ({
  layout: { background: { color: "transparent" }, textColor: css("--t-muted"), fontSize: 11 },
  grid: { vertLines: { color: css("--t-line") + "55" }, horzLines: { color: css("--t-line") + "55" } },
  rightPriceScale: { borderColor: css("--t-line") },
  timeScale: { borderColor: css("--t-line"), timeVisible: true, secondsVisible: false },
});
const bodies = () => {
  const up = css("--t-gain");
  const down = css("--t-loss");
  return { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false };
};

type Parts = { chart: IChartApi; series: ISeriesApi<"Candlestick">; markers: ISeriesMarkersPluginApi<Time> };

/** The MT5 broker's candles with the desk's own orders drawn on them. */
export function Mt5Chart({ market, trades }: { market: ChartMarket; trades: ChartTrade[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const trade = trades.find((t) => t.id === picked) ?? trades[0] ?? null;
  const [chosenFrame, setChosenFrame] = useState<ChartFrame | null>(null);
  const tf = chosenFrame ?? trade?.frame ?? "5min";
  const [data, setData] = useState<(Candles & { tf: ChartFrame }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [parts, setParts] = useState<Parts | null>(null);
  const [theme, setTheme] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const focused = useRef("");
  const drawn = useRef<{ parts: Parts; bars: Bar[] } | null>(null);
  const [dense, setDense] = useState(false); // zoomed out so far that the arrows' words would overlap
  const [full, setFull] = useState(false);
  const frame = useRef<HTMLDivElement>(null);

  // The chart itself, made once in the browser.
  useEffect(() => {
    let chart: IChartApi | null = null;
    let stop = false;
    import("lightweight-charts").then(({ createChart, CandlestickSeries, createSeriesMarkers }) => {
      if (stop || !box.current) return;
      chart = createChart(box.current, { ...look(), autoSize: true, handleScroll: { vertTouchDrag: false } });
      // Zooming out stops at the oldest candle, zooming in at a few wide ones.
      chart.timeScale().applyOptions({ minBarSpacing: 0.3, maxBarSpacing: 60, fixLeftEdge: true, rightOffset: 6 });
      const scale = chart.timeScale();
      scale.subscribeVisibleLogicalRangeChange(() => setDense(scale.options().barSpacing < 5));
      const series = chart.addSeries(CandlestickSeries, bodies());
      setParts({ chart, series, markers: createSeriesMarkers(series, []) });
    }, () => setFailed(true));
    const o = new MutationObserver(() => setTheme((n) => n + 1));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      stop = true;
      o.disconnect();
      chart?.remove();
      setParts(null);
    };
  }, []);

  useEffect(() => {
    parts?.chart.applyOptions(look());
    parts?.series.applyOptions(bodies());
  }, [parts, theme]);

  // Candles: all of them once, then the last few every 5 seconds while the tab is visible.
  useEffect(() => {
    let stop = false;
    let busy = false;
    let bars: Bar[] = [];
    const get = async (count: number): Promise<Candles> => {
      const r = await fetch(`/mt5/candles?market=${market}&tf=${tf}&count=${count}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
      if (!r.ok) throw new Error();
      return r.json();
    };
    const tick = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        let d = await get(bars.length ? 5 : COUNT);
        const last = bars[bars.length - 1];
        if (last && d.bars[0].time > last.time) {
          bars = []; // away too long: the few new candles do not reach the old ones
          d = await get(COUNT);
        }
        bars = [...bars.filter((b) => b.time < d.bars[0].time), ...d.bars];
        if (!stop) {
          setData({ symbol: d.symbol, bars, tf });
          setFailed(false);
        }
      } catch {
        if (!stop) setFailed(true);
      } finally {
        busy = false;
      }
    };
    tick();
    const id = setInterval(tick, EVERY_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      stop = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [market, tf]);

  const bars = data?.tf === tf ? data.bars : null;

  useEffect(() => {
    if (!parts || !bars) return;
    const old = drawn.current;
    drawn.current = { parts, bars };
    // Only the newest candles change every 5 seconds: redrawing them all would fight a zoom or drag in progress.
    const last = old?.parts === parts && old.bars[0].time === bars[0].time ? old.bars[old.bars.length - 1].time : null;
    if (last !== null && bars[bars.length - 1].time >= last) {
      for (const b of bars) if (b.time >= last) parts.series.update({ ...b, time: shown(b.time) });
    } else parts.series.setData(bars.map((b) => ({ ...b, time: shown(b.time) })));
  }, [parts, bars]);

  const newest = bars ? bars[bars.length - 1].time : null;

  /** Moves the view to the picked trade and fits the prices again. */
  const showTrade = useCallback(() => {
    const all = drawn.current?.bars;
    if (!parts || !all) return;
    const at = (iso: string) => all.findIndex((b) => b.time === barAt(all, sec(iso)));
    const end = trade?.closedAt ? at(trade.closedAt) : -1;
    const right = end < 0 ? all.length - 1 : end;
    const from = trade ? at(trade.openedAt) : -1;
    parts.chart.priceScale("right").applyOptions({ autoScale: true });
    parts.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, Math.min(from < 0 ? right : from - 25, right - 60)), to: right + 8 });
  }, [parts, trade]);

  /** Zooms by a step: around the newest candle while it is in view, else around the middle. */
  const zoom = (by: number) => {
    const scale = parts?.chart.timeScale();
    const r = scale?.getVisibleLogicalRange();
    const n = drawn.current?.bars.length;
    if (!scale || !r || !n) return;
    const width = Math.min(n + 8, Math.max(MIN_BARS, (r.to - r.from) * by));
    const hold = r.to >= n - 1 ? 1 : 0.5;
    const from = Math.max(0, r.from + (r.to - r.from) * hold - width * hold);
    scale.setVisibleLogicalRange({ from, to: from + width });
  };

  const latest = () => {
    parts?.chart.priceScale("right").applyOptions({ autoScale: true });
    parts?.chart.timeScale().scrollToRealTime();
  };

  // Full screen as a top-layer element, which also works on an iPhone. The chart itself is not made again.
  useEffect(() => {
    if (!full) return;
    frame.current?.showPopover?.();
    parts?.chart.applyOptions({ handleScroll: { vertTouchDrag: true } });
    const key = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    document.addEventListener("keydown", key);
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", key);
      document.documentElement.style.overflow = "";
      parts?.chart.applyOptions({ handleScroll: { vertTouchDrag: false } });
    };
  }, [full, parts]);

  // Every trade's entry and exit, and the picked one's levels as lines.
  useEffect(() => {
    const bars = drawn.current?.bars;
    if (!parts || !bars || newest === null) return;
    const [up, down, accent] = [css("--t-gain"), css("--t-loss"), css("--t-accent")];
    const marks: SeriesMarker<Time>[] = [];
    for (const t of trades) {
      const a = barAt(bars, sec(t.openedAt));
      const buy = t.side === "buy";
      if (a !== null) marks.push({ time: shown(a), position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: buy ? up : down, text: dense ? "" : `${buy ? "Buy" : "Sell"} ${CHART_FRAMES[t.frame].label}` });
      const z = t.closedAt ? barAt(bars, sec(t.closedAt)) : null;
      if (z !== null) marks.push({ time: shown(z), position: buy ? "aboveBar" : "belowBar", shape: "circle", color: (t.profit ?? 0) >= 0 ? up : down, text: dense ? "" : `Closed ${t.profit === null ? "" : money(t.profit)}` });
    }
    parts.markers.setMarkers(marks.sort((a, b) => (a.time as number) - (b.time as number)));
    if (!trade) return;
    const rows: [number | null, string, string][] = [
      [trade.entry, accent, `${trade.side === "buy" ? "Buy" : "Sell"} ${trade.lots}`],
      [trade.stop, down, "Stop"],
      [trade.target, up, "Target"],
      ...(trade.exit === null ? [] : [[trade.exit, css("--t-muted"), "Closed"] as [number, string, string]]),
    ];
    const lines: IPriceLine[] = rows.flatMap(([price, color, title]) => (price === null ? [] : [parts.series.createPriceLine({ price, color, title, lineWidth: 1, lineStyle: title === "Closed" ? 1 : title === "Stop" || title === "Target" ? 2 : 0, axisLabelVisible: true })]));
    // Keep the order's lines in view while the trade itself is; elsewhere they would only squash the candles.
    const start = barAt(bars, sec(trade.openedAt));
    const end = trade.closedAt ? barAt(bars, sec(trade.closedAt)) : null;
    const levels = rows.flatMap(([p]) => p ?? []);
    parts.series.applyOptions({
      autoscaleInfoProvider: (own: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => {
        const r = own();
        const view = parts.chart.timeScale().getVisibleRange();
        if (!r?.priceRange || !view || start === null || shown(start) > (view.to as number) || (end !== null && shown(end) < (view.from as number))) return r;
        return { ...r, priceRange: fitLevels(r.priceRange, levels) };
      },
    });
    const key = `${trade.id} ${tf}`;
    if (focused.current !== key) {
      focused.current = key; // move to the trade once, then leave the view to the user
      showTrade();
    }
    return () => lines.forEach((l) => parts.series.removePriceLine(l));
  }, [parts, newest, trades, trade, tf, theme, dense, showTrade]);

  const last = bars?.[bars.length - 1]?.close ?? null;
  const live = trade?.open && last !== null ? (last - trade.entry) * (trade.side === "buy" ? 1 : -1) * trade.lots * UNITS[market] : null;
  const result = trade?.open ? live : (trade?.profit ?? null);

  return (
    <Panel title="MT5 chart with your orders">
      {trades.length > 0 ? (
        <div role="group" aria-label="Trade shown" className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 py-1">
          {trades.map((t) => (
            <button key={t.id} type="button" aria-pressed={t === trade}
              onClick={() => { setPicked(t.id); setChosenFrame(null); }}
              className={`shrink-0 rounded-xl px-3 py-2 text-left text-xs transition-colors ${t === trade ? "bg-accent/15 ring-1 ring-accent/40" : "bg-panel-2/60 hover:bg-panel-2"}`}>
              <span className="block font-medium">
                <span className={t.side === "buy" ? "text-gain" : "text-loss"}>{t.side === "buy" ? "Buy" : "Sell"}</span> {CHART_FRAMES[t.frame].label}
                {t.open ? <span className="text-accent"> Open</span> : t.profit !== null && <span className={`num ${t.profit >= 0 ? "text-gain" : "text-loss"}`}> {money(t.profit)}</span>}
              </span>
              <span className="block text-muted">{when(t.openedAt)}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="mb-3 text-sm text-muted">No orders placed yet. The next one appears on this chart.</p>
      )}
      <div ref={frame} popover={full ? "manual" : undefined}
        className={full ? "fixed inset-0 m-0 flex h-dvh max-h-none w-screen max-w-none flex-col border-0 bg-bg px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] text-ink" : ""}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label="Chart timeframe" className="flex gap-1 rounded-full bg-panel-2 p-1">
            {FRAMES.map((k) => (
              <button key={k} type="button" aria-pressed={tf === k} onClick={() => setChosenFrame(k)}
                className={`rounded-full px-3 py-1.5 text-xs transition-colors ${tf === k ? "bg-accent/15 font-medium text-ink ring-1 ring-accent/40" : "text-muted hover:text-ink"}`}>
                {CHART_FRAMES[k].label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Chart view" className="flex gap-1">
            <Tool label="Zoom out" onClick={() => zoom(1.5)}>−</Tool>
            <Tool label="Zoom in" onClick={() => zoom(1 / 1.5)}>+</Tool>
            <Tool onClick={latest}>Latest</Tool>
            {trade && <Tool onClick={showTrade}>Trade</Tool>}
            <Tool onClick={() => setFull(!full)}>{full ? "Close" : "Full screen"}</Tool>
          </div>
        </div>
        {/* One finger up or down scrolls the page; sideways and pinch belong to the chart. */}
        <div className={`relative select-none ${full ? "min-h-0 flex-1 touch-none" : "h-[360px] touch-pan-y md:h-[480px]"}`}>
          <div ref={box} className="absolute inset-0" />
          {!bars && (
            <p role={failed ? "alert" : "status"} className="absolute inset-0 grid place-content-center p-6 text-center text-sm text-muted">
              {failed ? "MT5 is not answering, so the chart cannot load. Trying again." : "Loading candles from MT5"}
            </p>
          )}
        </div>
      </div>
      {trade && (
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-3 text-sm sm:grid-cols-5">
          {([
            ["Entry", px(trade.entry), ""],
            ["Stop", trade.stop === null ? "–" : px(trade.stop), "text-loss"],
            ["Target", trade.target === null ? "–" : px(trade.target), "text-gain"],
            trade.exit === null ? ["Price now", last === null ? "–" : px(last), ""] : ["Closed at", px(trade.exit), ""],
            [trade.open ? "Profit now" : "Result", result === null ? "–" : money(result), result === null ? "" : result >= 0 ? "text-gain" : "text-loss"],
          ] as const).map(([label, value, c]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className={`num font-semibold ${c}`}>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-3 text-xs text-muted">
        {data?.symbol ? `${data.symbol}, your broker's prices, times in IST.` : "Your broker's prices, times in IST."}
        {failed && bars ? " MT5 stopped answering, so this may be out of date." : ""} Arrows are entries, circles are exits. Pinch or scroll over the chart to zoom, drag to move.
      </p>
    </Panel>
  );
}

function Tool({ label, onClick, children }: { label?: string; onClick: () => void; children: string }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`h-9 min-w-9 rounded-lg border border-line px-2.5 hover:bg-panel-2 ${label ? "text-lg leading-none" : "text-xs"}`}>
      {children}
    </button>
  );
}
