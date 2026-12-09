"use client";

import {
  Component,
  createElement,
  createRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

// The motion the whole app shares. Everything eases out with the curve of
// the CSS (ease-out-quart), can be interrupted halfway and starts from where
// it is on screen, and stands still for anyone who asks for reduced motion.

export const EASE_OUT = "cubic-bezier(0.25, 1, 0.5, 1)";

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

// Layout effects measure before the first paint. On the server there is
// nothing to measure.
const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

// The animation currently moving an element, so a new one can take over.
const runningAnimations = new WeakMap<Element, Animation>();

function enterKeyframes(reduce: boolean): Keyframe[] {
  return reduce
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [
        { opacity: 0, transform: "scale(0.96)" },
        { opacity: 1, transform: "none" },
      ];
}

// FLIP: when `flipKey` changes (typically the ids in their order), every
// descendant with a `data-flip-id` glides from where it was on screen to its
// new place, and new ones fade in where they belong. A move that is still
// running when the order changes again continues from its current position.
// Elements with `data-dragging` are left alone, they follow the pointer.
type FlipSnapshot = Map<string, DOMRect>;

export class Flip extends Component<
  React.HTMLAttributes<HTMLElement> & {
    as?: "div" | "ul" | "tbody";
    flipKey: string;
    children: React.ReactNode;
  }
> {
  private container = createRef<HTMLElement>();

  private items(): HTMLElement[] {
    return [
      ...(this.container.current?.querySelectorAll<HTMLElement>(
        "[data-flip-id]"
      ) ?? []),
    ];
  }

  getSnapshotBeforeUpdate(previous: { flipKey: string }): FlipSnapshot | null {
    if (previous.flipKey === this.props.flipKey) return null;
    return new Map(
      this.items().map((item) => [
        item.dataset.flipId ?? "",
        item.getBoundingClientRect(),
      ])
    );
  }

  componentDidUpdate(
    _previous: unknown,
    _state: unknown,
    snapshot: FlipSnapshot | null
  ) {
    if (!snapshot) return;
    const reduce = prefersReducedMotion();
    const items = this.items().filter(
      (item) => item.dataset.dragging === undefined
    );
    // Measure the new layout without the moves still running. The snapshot
    // already holds where those elements were on screen.
    items.forEach((item) => runningAnimations.get(item)?.cancel());
    const rects = items.map((item) => item.getBoundingClientRect());
    items.forEach((item, index) => {
      const first = snapshot.get(item.dataset.flipId ?? "");
      const last = rects[index];
      if (!first) {
        // Hidden lists (the phone view on a desktop) have nothing to show.
        if (last.width === 0) return;
        runningAnimations.set(
          item,
          item.animate(enterKeyframes(reduce), {
            duration: 220,
            easing: EASE_OUT,
          })
        );
        return;
      }
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (reduce || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) return;
      runningAnimations.set(
        item,
        item.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
          { duration: 300, easing: EASE_OUT }
        )
      );
    });
  }

  render() {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { as = "div", flipKey, children, ...rest } = this.props;
    return createElement(as, { ...rest, ref: this.container }, children);
  }
}

// Lets elements leave before they are removed: they fade and shrink a
// little, and the caller removes them once `finished` resolves (a Flip
// around them then closes the gap). `cancel` brings them back, e.g. when the
// deletion failed.
export function animateOut(elements: Iterable<Element>): {
  finished: Promise<void>;
  cancel: () => void;
} {
  const reduce = prefersReducedMotion();
  const animations = [...elements].map((element) =>
    element.animate(
      reduce
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, transform: "none" },
            { opacity: 0, transform: "scale(0.96)" },
          ],
      { duration: reduce ? 120 : 160, easing: EASE_OUT, fill: "forwards" }
    )
  );
  return {
    finished: Promise.all(
      animations.map((animation) => animation.finished.catch(() => undefined))
    ).then(() => undefined),
    cancel: () => animations.forEach((animation) => animation.cancel()),
  };
}

// A number that counts to its new value instead of jumping, and rolls in
// from below when it grows (from above when it shrinks). A change during the
// count continues from the number currently shown. Screen readers only get
// the final value.
export function AnimatedNumber({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const shownRef = useRef(value);
  const [roll, setRoll] = useState<{ id: number; up: boolean } | null>(null);

  useEffect(() => {
    const from = shownRef.current;
    if (from === value) return;
    setRoll((current) => ({ id: (current?.id ?? 0) + 1, up: value > from }));
    if (prefersReducedMotion() || Math.abs(value - from) <= 1) {
      shownRef.current = value;
      setShown(value);
      return;
    }
    const duration = Math.min(700, 300 + Math.abs(value - from) * 25);
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 4);
      const current = Math.round(from + (value - from) * eased);
      shownRef.current = current;
      setShown(current);
      if (progress < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return (
    <>
      <span
        key={roll?.id}
        aria-hidden
        className={`inline-block tabular-nums ${
          roll ? (roll.up ? "animate-number-up" : "animate-number-down") : ""
        }`}
      >
        {shown}
      </span>
      <span className="sr-only">{value}</span>
    </>
  );
}

// A highlight that slides to the selected option instead of jumping: the
// underline of a tab bar or the thumb of a segmented control. The container
// must be positioned and the options (marked with `data-indicator-key`)
// must sit directly in it as far as positioning goes, so their offsets are
// measured from it. Offsets ignore transforms, so a pressed (scaled) option
// does not throw the highlight off.
export function useIndicator<C extends HTMLElement>(
  activeKey: string | null | undefined,
  mode: "fill" | "underline" = "fill"
) {
  const containerRef = useRef<C>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const placedKey = useRef<string | null | undefined>(undefined);
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;
  // Follows resizes of the container (fonts loading, a rotated phone). Set
  // up once the container exists, which may be after the first render.
  const resizeWatch = useRef<{
    element: HTMLElement;
    observer: ResizeObserver;
  } | null>(null);

  // After every render: the option may have moved or changed its width
  // (e.g. a count next to a tab label grew).
  useIsomorphicLayoutEffect(() => {
    const container = containerRef.current;
    const moved =
      placedKey.current !== undefined && placedKey.current !== activeKey;
    placeIndicator(
      container,
      indicatorRef.current,
      activeKey,
      mode,
      moved && !prefersReducedMotion()
    );
    placedKey.current = activeKey;

    if (resizeWatch.current?.element !== container) {
      resizeWatch.current?.observer.disconnect();
      resizeWatch.current = null;
      if (container) {
        const observer = new ResizeObserver(() =>
          placeIndicator(
            container,
            indicatorRef.current,
            activeKeyRef.current,
            mode,
            false
          )
        );
        observer.observe(container);
        resizeWatch.current = { element: container, observer };
      }
    }
  });

  useEffect(() => () => resizeWatch.current?.observer.disconnect(), []);

  return { containerRef, indicatorRef };
}

function placeIndicator(
  container: HTMLElement | null,
  indicator: HTMLElement | null,
  key: string | null | undefined,
  mode: "fill" | "underline",
  animate: boolean
) {
  if (!container || !indicator) return;
  const target =
    key == null
      ? null
      : container.querySelector<HTMLElement>(
          `[data-indicator-key="${CSS.escape(key)}"]`
        );
  if (!target) {
    indicator.style.opacity = "0";
    return;
  }
  // A highlight that was hidden appears in place instead of sliding in from
  // wherever it was last.
  const jump = !animate || indicator.style.opacity !== "1";
  if (jump) indicator.style.transition = "none";
  indicator.style.width = `${target.offsetWidth}px`;
  if (mode === "fill") {
    indicator.style.height = `${target.offsetHeight}px`;
    indicator.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
  } else {
    indicator.style.transform = `translateX(${target.offsetLeft}px)`;
  }
  if (jump) {
    // Apply the position before the transition comes back.
    void indicator.offsetWidth;
    indicator.style.transition = "";
  }
  indicator.style.opacity = "1";
}

// The content of a newly chosen tab, view or date slides in from the side it
// comes from: from the right when moving forward in `order`, from the left
// when going back. Nothing on the first render. Kept until `current`
// changes again, so a re-render cannot cut the slide short.
export function useEnterFrom(order: readonly string[], current: string): string {
  const state = useRef({ current, className: "" });
  if (state.current.current !== current) {
    const forward = order.indexOf(current) > order.indexOf(state.current.current);
    state.current = {
      current,
      className: forward ? "animate-enter-from-right" : "animate-enter-from-left",
    };
  }
  return state.current.className;
}

// A button that leans a few pixels toward the mouse while it hovers over
// it, through the `translate` property (`.btn` eases it, so the movement
// trails the pointer softly). Only for a real mouse, not for touch. Returns
// a callback ref, so it also works on buttons that are rendered later.
export function useMagnetic<T extends HTMLElement>() {
  const detach = useRef<(() => void) | null>(null);
  return useCallback((element: T | null) => {
    detach.current?.();
    detach.current = null;
    if (!element) return;
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    let leanX = 0;
    let leanY = 0;
    function onMove(event: PointerEvent) {
      if (
        !element ||
        event.pointerType !== "mouse" ||
        !finePointer.matches ||
        prefersReducedMotion()
      )
        return;
      // The layout box without the lean itself, so the lean does not feed
      // back into the next one.
      const rect = element.getBoundingClientRect();
      const x = (event.clientX - (rect.left - leanX)) / rect.width - 0.5;
      const y = (event.clientY - (rect.top - leanY)) / rect.height - 0.5;
      leanX = x * 8;
      leanY = y * 6;
      element.style.translate = `${leanX.toFixed(2)}px ${leanY.toFixed(2)}px`;
    }
    function onLeave() {
      leanX = 0;
      leanY = 0;
      if (element) element.style.translate = "";
    }
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerleave", onLeave);
    detach.current = () => {
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerleave", onLeave);
    };
  }, []);
}

// A soft light under the mouse on a dense table, so the eye keeps its place
// in the grid. The glow is one fixed-size element moved with a transform,
// which the browser composites without repainting the table.
export function Spotlight({
  className = "",
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const glowRef = useRef<HTMLSpanElement>(null);
  return (
    <div
      className={`relative ${className}`}
      onPointerMove={(event) => {
        const glow = glowRef.current;
        if (!glow || event.pointerType !== "mouse") return;
        const rect = event.currentTarget.getBoundingClientRect();
        glow.style.transform = `translate(${event.clientX - rect.left - 240}px, ${event.clientY - rect.top - 240}px)`;
        glow.style.opacity = "1";
      }}
      onPointerLeave={() => {
        if (glowRef.current) glowRef.current.style.opacity = "0";
      }}
    >
      {children}
      {/* On the level of the sticky first column and after it, so the glow
          also lies over the names instead of ending at their edge. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 z-sticky overflow-hidden rounded-lg"
      >
        <span
          ref={glowRef}
          className="absolute left-0 top-0 h-[480px] w-[480px] rounded-full bg-[radial-gradient(closest-side,rgb(var(--indigo-500)/0.045),transparent)] opacity-0 transition-opacity duration-300 ease-out-quart dark:bg-[radial-gradient(closest-side,rgb(var(--indigo-500)/0.06),transparent)]"
        />
      </span>
    </div>
  );
}

// Swaps one icon (or a whole icon-and-label) for another by morphing: the
// old one shrinks and blurs away while the new one grows out of the same
// spot. All variants stay stacked in one grid cell, so a button keeps the
// width of its widest content and the swap can reverse halfway.
export function Swap<K extends string>({
  active,
  items,
  kind = "icon",
}: {
  active: K;
  items: Record<K, React.ReactNode>;
  kind?: "icon" | "content";
}) {
  return (
    <span className={`swap ${kind === "content" ? "swap-content" : ""}`}>
      {(Object.keys(items) as K[]).map((key) => (
        <span
          key={key}
          data-active={key === active}
          aria-hidden={key === active ? undefined : true}
        >
          {items[key]}
        </span>
      ))}
    </span>
  );
}

// Content that is collapsed or otherwise out of view must not be reachable
// with the keyboard. React 18 does not know `inert` yet, so it is passed as
// a plain attribute.
export function inertWhen(hidden: boolean): Record<string, string> {
  return hidden ? { inert: "" } : {};
}
