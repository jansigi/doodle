"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { handleRadioKeys } from "./ui";
import { useIndicator } from "./motion";

type ThemePreference = "system" | "light" | "dark";

const STORAGE_KEY = "theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

// Runs inline in <head> before the first paint, so a dark page never flashes
// light. Without a stored choice the system setting decides.
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${STORAGE_KEY}");var d=t==="dark"||(t!=="light"&&matchMedia("${DARK_QUERY}").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`;

const OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  icon: React.ReactNode;
}> = [
  { value: "system", label: "Wie System", icon: <Monitor aria-hidden /> },
  { value: "light", label: "Hell", icon: <Sun aria-hidden /> },
  { value: "dark", label: "Dunkel", icon: <Moon aria-hidden /> },
];

const VALUES = OPTIONS.map((option) => option.value);

function readPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

function applyTheme(preference: ThemePreference) {
  const dark =
    preference === "dark" ||
    (preference === "system" && window.matchMedia(DARK_QUERY).matches);
  const root = document.documentElement;
  if (root.classList.contains("dark") === dark) return;
  // Colors switch in one frame: without this, only the elements with a
  // color transition would fade while the rest jumps.
  root.classList.add("theme-switching");
  root.classList.toggle("dark", dark);
  void window.getComputedStyle(root).color;
  requestAnimationFrame(() => root.classList.remove("theme-switching"));
}

export function ThemeSwitch() {
  // Unknown until mounted: the server cannot read the stored choice.
  const [preference, setPreference] = useState<ThemePreference | null>(null);

  useEffect(() => {
    setPreference(readPreference());
  }, []);

  // Follows the system live while no explicit choice is stored.
  useEffect(() => {
    if (preference !== "system") return;
    const media = window.matchMedia(DARK_QUERY);
    const onChange = () => applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [preference]);

  function select(value: ThemePreference) {
    setPreference(value);
    try {
      if (value === "system") localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Private mode: the choice still applies to this page view.
    }
    applyTheme(value);
  }

  const { containerRef, indicatorRef } = useIndicator<HTMLDivElement>(preference);

  return (
    <div
      ref={containerRef}
      role="radiogroup"
      aria-label="Darstellung"
      className="relative inline-flex gap-0.5 rounded-lg bg-slate-100 p-0.5"
      onKeyDown={(event) =>
        handleRadioKeys(event, VALUES, preference ?? undefined, select)
      }
    >
      {/* The thumb behind the selected option, sliding between them. */}
      <span
        ref={indicatorRef}
        aria-hidden
        className="motion-indicator absolute left-0 top-0 rounded-md bg-raised opacity-0 shadow-[0_1px_2px_rgb(15_23_42/0.08),0_0_0_1px_rgb(15_23_42/0.04)] transition-[transform,width,height,opacity] duration-[250ms] ease-out-quart dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]"
      />
      {OPTIONS.map((option) => {
        const selected = preference === option.value;
        // Before mounting, the system option is the tab stop.
        const tabStop = preference === null ? option.value === "system" : selected;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.label}
            title={option.label}
            tabIndex={tabStop ? 0 : -1}
            data-indicator-key={option.value}
            onClick={() => select(option.value)}
            className={`relative grid h-7 w-7 place-items-center rounded-md transition-[color,scale] duration-150 ease-out-quart focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 active:[scale:0.92] [&_svg]:h-3.5 [&_svg]:w-3.5 ${
              selected ? "text-slate-900" : "text-slate-500 hover:text-slate-900"
            }`}
          >
            {option.icon}
          </button>
        );
      })}
    </div>
  );
}
