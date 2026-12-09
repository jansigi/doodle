import type { Config } from "tailwindcss";

// Ease-out-quart: fast start, soft landing. Used for every state change.
const easeOut = "cubic-bezier(0.25, 1, 0.5, 1)";

// Every color the app uses reads its channels from a CSS variable, so the
// dark theme in globals.css swaps the whole palette at once. Opacity
// modifiers like `ring-indigo-500/60` keep working through <alpha-value>.
function themed(name: string): string {
  return `rgb(var(--${name}) / <alpha-value>)`;
}

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

function themedScale(hue: string): Record<number, string> {
  return Object.fromEntries(STEPS.map((step) => [step, themed(`${hue}-${step}`)]));
}

const config: Config = {
  // The `dark` class on <html> is set before the first paint by the script
  // in app/layout.tsx, from the stored choice or the system setting.
  darkMode: "class",
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // The page behind everything, the cards and panels on it, and the
        // thumb of a segmented control that sits on a slate-100 track.
        canvas: themed("canvas"),
        surface: themed("surface"),
        raised: themed("raised"),
        slate: themedScale("slate"),
        indigo: themedScale("indigo"),
        green: themedScale("green"),
        amber: themedScale("amber"),
        red: themedScale("red"),
      },
      // Focus rings sit on cards and dialogs, so their gap takes that color.
      ringOffsetColor: {
        DEFAULT: themed("surface"),
      },
      fontFamily: {
        sans: ["var(--font-geist-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-geist-mono)", "ui-monospace", "monospace"],
      },
      // Defined per theme in globals.css: dark surfaces need a light hairline
      // instead of a dark one, and deeper shadows to read at all.
      boxShadow: {
        xs: "var(--shadow-xs)",
        card: "var(--shadow-card)",
        popover: "var(--shadow-popover)",
        dialog: "var(--shadow-dialog)",
      },
      // Semantic stacking order, lowest first.
      zIndex: {
        sticky: "10",
        dropdown: "20",
        bar: "30",
        modal: "50",
        toast: "60",
      },
      transitionTimingFunction: {
        "out-quart": easeOut,
      },
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "dialog-in": {
          from: { opacity: "0", transform: "translateY(8px) scale(0.98)" },
          to: { opacity: "1", transform: "none" },
        },
        "pop-in": {
          from: { opacity: "0", transform: "translateY(-4px) scale(0.98)" },
          to: { opacity: "1", transform: "none" },
        },
        "rise-in": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "none" },
        },
        // Switching dates on the phone: the new date slides in from the
        // side it comes from.
        "enter-from-right": {
          from: { opacity: "0", transform: "translateX(12px)" },
          to: { opacity: "1", transform: "none" },
        },
        "enter-from-left": {
          from: { opacity: "0", transform: "translateX(-12px)" },
          to: { opacity: "1", transform: "none" },
        },
        countdown: {
          from: { transform: "scaleX(1)" },
          to: { transform: "scaleX(0)" },
        },
        // A changed number rolls in: from below when it grew, from above
        // when it shrank (see AnimatedNumber in app/motion.tsx).
        "number-up": {
          from: { opacity: "0", transform: "translateY(0.45em)" },
          to: { opacity: "1", transform: "none" },
        },
        "number-down": {
          from: { opacity: "0", transform: "translateY(-0.45em)" },
          to: { opacity: "1", transform: "none" },
        },
      },
      animation: {
        "fade-in": `fade-in 160ms ${easeOut}`,
        "dialog-in": `dialog-in 220ms ${easeOut}`,
        "pop-in": `pop-in 140ms ${easeOut}`,
        "rise-in": `rise-in 240ms ${easeOut}`,
        "enter-from-right": `enter-from-right 200ms ${easeOut}`,
        "enter-from-left": `enter-from-left 200ms ${easeOut}`,
        // The undo window of the undo toast.
        countdown: "countdown 10s linear forwards",
        "number-up": `number-up 220ms ${easeOut}`,
        "number-down": `number-down 220ms ${easeOut}`,
      },
    },
  },
  plugins: [],
};
export default config;
