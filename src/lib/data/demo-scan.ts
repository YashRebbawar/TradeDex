import "server-only";
import type { NewsItem, ScanHit, ScanRun } from "../types";
import { isTradingDay, nyTimeToDate, zonedParts } from "../market-clock";
import { demoBase } from "../market/demo";
import { store, tradingDaysBack } from "./demo";

// Demo mode: sample scan runs and news, made up so the Scanner and Watchlist
// can be tried. Every headline says it is a demo; links go to example.com.

const UNIVERSE = 244;

type Pick = { symbol: string; name: string; sector: string };
const DAILY: [Pick, string[]][] = [
  [{ symbol: "NVDA", name: "NVIDIA", sector: "Technology" }, ["breakout_20d"]],
  [{ symbol: "XOM", name: "Exxon Mobil", sector: "Energy" }, ["breakout_20d"]],
  [{ symbol: "CCL", name: "Carnival", sector: "Consumer Discretionary" }, ["bull_flag"]],
  [{ symbol: "JPM", name: "JPMorgan Chase", sector: "Financials" }, ["reclaim_ma20"]],
  [{ symbol: "F", name: "Ford", sector: "Consumer Discretionary" }, ["reclaim_ma20"]],
  [{ symbol: "PFE", name: "Pfizer", sector: "Health Care" }, ["oversold"]],
  [{ symbol: "PLUG", name: "Plug Power", sector: "Industrials" }, ["oversold", "oversold_bounce"]],
  [{ symbol: "KO", name: "Coca-Cola", sector: "Consumer Staples" }, ["breakout_20d"]],
];
const ORB: Pick[] = [
  { symbol: "IBIT", name: "iShares Bitcoin Trust", sector: "ETF" },
  { symbol: "AMD", name: "Advanced Micro Devices", sector: "Technology" },
  { symbol: "TSLA", name: "Tesla", sector: "Consumer Discretionary" },
  { symbol: "SOFI", name: "SoFi Technologies", sector: "Financials" },
  { symbol: "UBER", name: "Uber", sector: "Industrials" },
  { symbol: "XLE", name: "Energy Select Sector SPDR", sector: "ETF" },
];

const vol = (s: string) => 1_000_000 + ((s.charCodeAt(0) * 7919 + s.length * 104729) % 40) * 1_000_000;
const two = (n: number) => +n.toFixed(2);

function orbRun(day: string, cutoffMin: number): ScanRun {
  const asOf = nyTimeToDate(day, cutoffMin);
  const hits: ScanHit[] = ORB.slice(0, 2 + Math.floor((cutoffMin - 590) / 5)).map((p, i) => {
    const base = demoBase(p.symbol);
    const orHigh = two(base * 1.003);
    const orLow = two(base * 0.994);
    const price = two(orHigh * (1.001 + 0.0012 * i));
    const at = 590 + 5 * i;
    const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    return {
      ...p, setups: ["orb"], price, volume: Math.round(vol(p.symbol) / 8), at: hhmm(at), barStart: hhmm(at - 5), orHigh, orLow,
      pctOver: two((price / orHigh - 1) * 100), volRatio: two(1.2 + 0.3 * i),
    };
  });
  return {
    id: `demo-orb-${day}-${cutoffMin}`, type: "orb", tradingDate: day, asOf: asOf.toISOString(),
    startedAt: new Date(asOf.getTime() + 2_000).toISOString(), finishedAt: new Date(asOf.getTime() + 6_400).toISOString(),
    requested: UNIVERSE, scanned: 241, usable: 236, failed: 3, cutoff: `${String(Math.floor(cutoffMin / 60)).padStart(2, "0")}:${String(cutoffMin % 60).padStart(2, "0")}`, hits, note: "Demo data, made up.",
  };
}

function dailyRun(day: string): ScanRun {
  const asOf = nyTimeToDate(day, 7 * 60);
  return {
    id: `demo-daily-${day}`, type: "daily", tradingDate: day, asOf: asOf.toISOString(),
    startedAt: asOf.toISOString(), finishedAt: new Date(asOf.getTime() + 4_100).toISOString(),
    requested: UNIVERSE, scanned: 243, usable: 198, failed: 1, cutoff: null,
    hits: DAILY.map(([p, setups]) => ({
      ...p, setups, price: demoBase(p.symbol), volume: vol(p.symbol), closeDate: tradingDaysBack(day, 1),
      rsi: setups.includes("oversold") ? 26.4 : 58.1, high20: two(demoBase(p.symbol) * 0.99), ma20: two(demoBase(p.symbol) * 0.97),
    })),
    note: "Demo data, made up.",
  };
}

/** The last five days of sample runs: a daily scan each morning, opening-range scans every 5 minutes from 9:50. */
export function demoScanRuns(now: Date): ScanRun[] {
  const { date, minutes } = zonedParts(now);
  const runs: ScanRun[] = [];
  for (let back = 0; back < 5; back++) {
    const day = tradingDaysBack(date, back);
    const live = day === date && isTradingDay(date);
    if (!live || minutes >= 7 * 60) runs.push(dailyRun(day));
    const lastCut = live ? Math.min(Math.floor(minutes / 5) * 5, 11 * 60 + 30) : 10 * 60 + 10;
    for (let m = 590; m <= lastCut; m += 5) runs.push(orbRun(day, m));
  }
  return runs.sort((a, b) => b.asOf.localeCompare(a.asOf));
}

export function demoNews(symbols: string[], now: Date): NewsItem[] {
  const out: NewsItem[] = [];
  const kinds: [string, string[], boolean, "headline" | "filing"][] = [
    ["Demo headline: {S} trades higher in early session", [], false, "headline"],
    ["Demo headline: analyst raises price target on {S}", ["analyst"], false, "headline"],
    ["Demo filing: {S} filed an 8-K: earnings results", ["earnings"], true, "filing"],
  ];
  symbols.forEach((s, i) => {
    kinds.slice(0, 1 + (i % 3)).forEach(([t, tags, important, kind], j) => {
      const id = `demo-news-${s}-${j}`;
      out.push({
        id, symbol: s, source: kind === "filing" ? "SEC EDGAR (demo)" : "Demo", kind, form: kind === "filing" ? "8-K" : null, important,
        title: t.replace("{S}", s), summary: "", url: `https://example.com/demo/${s.toLowerCase()}/${j}`, tags, touches: [s],
        publishedAt: new Date(now.getTime() - (j * 95 + i * 17 + 20) * 60_000).toISOString(), seen: store.seenNews.has(id),
      });
    });
  });
  return out.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}
