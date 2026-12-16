import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";

/*
 * A sheet over the page that leaves the menu and the chapter tabs uncovered and usable. It starts under
 * whatever is marked data-sheet-below (menu, chapter chips, cook mode's bar with its timers) and stops
 * left of data-sheet-beside (the tabs down the side of the open book). The header stays at the top, the
 * footer at the bottom, and only the middle scrolls. When a phone's keyboard opens, it shrinks to fit above it.
 */

/** The least height a sheet can work in. With less room (a phone on its side, typing) it may cover the bars. */
const MIN_HEIGHT = 200;

interface Box { top: number; right: number; bottom: number }

function room(): Box {
  const w = document.documentElement.clientWidth;
  const h = window.innerHeight;
  const vv = window.visualViewport;
  // Pinch-zoomed: ignore the visual viewport, it's only a part of the page then.
  const typing = vv && vv.scale < 1.05;
  const seenTop = typing ? Math.max(0, vv.offsetTop) : 0;
  const seenBottom = typing ? Math.min(h, vv.offsetTop + vv.height) : h;
  const bars = [...document.querySelectorAll("[data-sheet-below]")]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.height > 0)
    .map((r) => r.bottom)
    .filter((b) => b > seenTop && seenBottom - b >= MIN_HEIGHT);
  const beside = document.querySelector("[data-sheet-beside]")?.getBoundingClientRect();
  return {
    top: Math.round(Math.max(seenTop, ...bars)),
    right: beside?.width ? Math.round(w - beside.left + 8) : 0, // 8: the tabs stick out a little
    bottom: Math.max(0, Math.round(h - seenBottom)),
  };
}

export function PageSheet({ heading, sub, icon, headerClass = "", closeLabel = "Close", onClose, footer, scrollRef, children }: {
  heading: string;
  sub?: string;
  icon?: ReactNode;
  headerClass?: string;
  closeLabel?: string;
  onClose: () => void;
  /** Stays at the bottom, e.g. a question box */
  footer?: ReactNode;
  /** The part that scrolls */
  scrollRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const [box, setBox] = useState<Box>(room);
  const outer = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();

  useLayoutEffect(() => {
    const measure = () => setBox((old) => {
      const b = room();
      return old.top === b.top && old.right === b.right && old.bottom === b.bottom ? old : b;
    });
    measure();
    const vv = window.visualViewport;
    const ro = new ResizeObserver(measure);
    ro.observe(document.documentElement);
    document.querySelectorAll("[data-sheet-below], [data-sheet-beside]").forEach((el) => ro.observe(el));
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    vv?.addEventListener("resize", measure);
    vv?.addEventListener("scroll", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      vv?.removeEventListener("resize", measure);
      vv?.removeEventListener("scroll", measure);
    };
  }, []);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("dialog[open], [aria-modal=true]")) return;
      const sheets = document.querySelectorAll("[data-page-sheet]");
      if (sheets[sheets.length - 1] === outer.current) close.current();
    };
    // Using the menu or a chapter tab puts the sheet away.
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest?.("[data-sheet-below], [data-sheet-beside]")) close.current();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick, true);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      ref={outer}
      data-page-sheet
      className="fixed left-0 z-[45] flex items-end justify-center overflow-hidden overscroll-none bg-ink/45 pt-2 sm:p-3 short:p-0 print:hidden"
      style={box}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={panel}
        role="dialog"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex h-full w-full flex-col overflow-hidden rounded-t-3xl bg-paper text-ink shadow-2xl outline-none sm:max-w-[44rem] sm:rounded-3xl short:rounded-none"
        style={box.top === 0 ? { paddingTop: "env(safe-area-inset-top)" } : undefined}
      >
        <div className={`flex shrink-0 items-center gap-3 border-b border-rule py-1.5 pr-2 pl-4 ${headerClass}`}>
          {icon}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="font-display text-2xl leading-tight font-semibold break-words short:text-xl">{heading}</h2>
            {sub && <p className="text-sm leading-tight break-words text-ink-soft short:hidden">{sub}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label={closeLabel}
            className="tap grid size-14 shrink-0 place-items-center rounded-full text-2xl font-semibold text-ink hover:bg-ink/10 short:size-12">
            <span aria-hidden>✕</span>
          </button>
        </div>
        <div ref={scrollRef} className={`relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pt-4 ${footer ? "pb-4" : "pb-[max(1rem,env(safe-area-inset-bottom))]"}`}>
          {children}
        </div>
        {footer && (
          <div className="shrink-0 border-t border-rule bg-paper px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] short:pb-2">{footer}</div>
        )}
      </div>
    </div>,
    document.body,
  );
}
