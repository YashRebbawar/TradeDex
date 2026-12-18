"use client";

import { useEffect, useRef, useState } from "react";

type Point = { label: string; value: number; detail: string };

/**
 * One-series line or area chart in R, with a zero baseline, a crosshair and a
 * tooltip on hover or keyboard focus. Used for the equity curve and for drawdown.
 */
export function RChart({ points, kind, title }: { points: Point[]; kind: "line" | "area"; title: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  // Draw at the real width, so text and lines keep their size on a phone instead of shrinking with the picture.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (points.length === 0) return null;

  const H = W < 480 ? 200 : 180;
  const pad = { l: 40, r: 12, t: 10, b: 22 };
  const values = points.map((p) => p.value);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const x = (i: number) => pad.l + (points.length === 1 ? 0.5 : i / (points.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + ((max - v) / span) * (H - pad.t - pad.b);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const area = `${path}L${x(points.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const ticks = [max, (max + min) / 2, min].filter((v, i, a) => a.indexOf(v) === i);
  const color = kind === "area" ? "var(--color-loss)" : "var(--color-accent)";

  const pick = (clientX: number, rect: DOMRect) => {
    const sx = ((clientX - rect.left) / rect.width) * W;
    const i = Math.round(((sx - pad.l) / (W - pad.l - pad.r)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  const h = hover === null ? null : points[hover];

  return (
    <div ref={box} className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none"
        role="img"
        aria-label={title}
        tabIndex={0}
        onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") setHover((i) => Math.min(points.length - 1, (i ?? -1) + 1));
          if (e.key === "ArrowLeft") setHover((i) => Math.max(0, (i ?? points.length) - 1));
          if (e.key === "Escape") setHover(null);
        }}
        onBlur={() => setHover(null)}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={1} strokeDasharray="2 4" />
            <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--color-muted)">
              {v.toFixed(1)}R
            </text>
          </g>
        ))}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="var(--color-muted)" strokeWidth={1} />
        {kind === "area" && <path d={area} fill={color} fillOpacity={0.12} />}
        <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <text x={pad.l} y={H - 6} fontSize={11} fill="var(--color-muted)">
          {points[0].label}
        </text>
        <text x={W - pad.r} y={H - 6} fontSize={11} fill="var(--color-muted)" textAnchor="end">
          {points[points.length - 1].label}
        </text>
        {h && hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="var(--color-muted)" strokeDasharray="3 3" />
            <circle cx={x(hover)} cy={y(h.value)} r={4.5} fill={color} stroke="var(--color-panel)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {h && hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-0 rounded-md border border-line bg-panel-2 px-2 py-1 text-xs shadow-lg"
          style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > points.length / 2 ? "-105%" : "5%"})` }}
        >
          <div className="num font-semibold">
            {h.value > 0 ? "+" : h.value < 0 ? "−" : ""}
            {Math.abs(h.value).toFixed(2)}R
          </div>
          <div className="text-muted">{h.detail}</div>
        </div>
      )}
    </div>
  );
}
