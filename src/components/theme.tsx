"use client";

import { useEffect, useState } from "react";
import { Icon, type IconName } from "./icons";

import { THEME_KEY as KEY } from "@/lib/theme-script";

export type ThemeChoice = "light" | "dark" | "system";

function apply(choice: ThemeChoice) {
  const resolved = choice === "system" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : choice;
  document.documentElement.setAttribute("data-theme", resolved);
}

const OPTIONS: { value: ThemeChoice; label: string; icon: IconName }[] = [
  { value: "light", label: "Light", icon: "themeLight" },
  { value: "dark", label: "Dark", icon: "themeDark" },
  { value: "system", label: "System", icon: "themeSystem" },
];

/** Light, dark or follow the device. Remembered on this device. */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [choice, setChoice] = useState<ThemeChoice | null>(null);

  useEffect(() => {
    const stored = (localStorage.getItem(KEY) as ThemeChoice | null) ?? "system";
    // Read once after mount: the server cannot know the device's choice.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setChoice(stored);
    const mq = matchMedia("(prefers-color-scheme: light)");
    const follow = () => {
      if ((localStorage.getItem(KEY) ?? "system") === "system") apply("system");
    };
    mq.addEventListener("change", follow);
    return () => mq.removeEventListener("change", follow);
  }, []);

  const pick = (c: ThemeChoice) => {
    setChoice(c);
    localStorage.setItem(KEY, c);
    apply(c);
  };

  return (
    <div role="radiogroup" aria-label="Theme" className={`glass inline-flex items-center gap-0.5 rounded-full p-0.5 ${compact ? "" : "w-full justify-between"}`}>
      {OPTIONS.map((o) => {
        const on = choice === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => pick(o.value)}
            title={o.label}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs transition-colors ${
              on ? "bg-accent/15 text-ink ring-1 ring-accent/40" : "text-muted hover:text-ink"
            }`}
          >
            <Icon name={o.icon} className="size-4" />
            {!compact && o.label}
            {compact && <span className="sr-only">{o.label}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Feeds the pointer position to `.spotlight` surfaces so their glow follows it. One listener for the page. */
export function SpotlightTracker() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || matchMedia("(hover: none)").matches) return;
    const move = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.(".spotlight") as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    };
    document.addEventListener("pointermove", move, { passive: true });
    return () => document.removeEventListener("pointermove", move);
  }, []);
  return null;
}

/** The fixed sky behind every page: aurora, stars at night, grain. Decorative. */
export function Sky() {
  return (
    <div className="sky" aria-hidden>
      <div className="blob b1" />
      <div className="blob b2" />
      <div className="blob b3" />
      <div className="stars" />
      <div className="stars far" />
      <div className="grain" />
    </div>
  );
}
