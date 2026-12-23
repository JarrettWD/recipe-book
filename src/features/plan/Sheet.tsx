import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PageSheet } from "../../components/PageSheet";
import { dayLabel } from "./week";

/** Bottom sheet on phones, centred on tablets. */
export function Sheet({ heading, onClose, children, footer, fit = false }: {
  heading: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Only as tall as what's in it */
  fit?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className={`m-0 mt-auto flex w-full max-w-none flex-col overflow-hidden rounded-t-3xl bg-paper p-0 text-ink shadow-2xl backdrop:bg-ink/45 sm:m-auto sm:w-[min(40rem,calc(100vw-2rem))] sm:rounded-3xl ${
        fit ? "h-fit max-h-[94dvh]" : "h-[88dvh] max-h-none sm:h-[min(85dvh,48rem)]"
      }`}
    >
      <div className="flex shrink-0 items-center gap-3 border-b border-rule px-4 py-2">
        <h2 id={titleId} className="min-w-0 flex-1 truncate font-display text-2xl font-semibold">{heading}</h2>
        <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="tap grid size-12 shrink-0 place-items-center rounded-full text-3xl text-ink-soft hover:bg-paper-deep">
          ×
        </button>
      </div>
      {children}
      {footer}
    </dialog>,
    document.body,
  );
}

/** Pick a day of the week; shows what's already planned on each. */
export function DayChooser({ heading, days, plan, wanted, onPick, onClose, inPage }: {
  heading: string;
  days: string[];
  /** The night they asked for */
  wanted?: string | null;
  plan: Record<string, { title: string }[]>;
  onPick: (day: string) => void;
  onClose: () => void;
  /** Opened from a PageSheet: the same kind of sheet, on top of it */
  inPage?: boolean;
}) {
  const list = (
      <ul className={inPage ? "space-y-2" : "min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-4"}>
        {days.map((day) => (
          <li key={day}>
            <button type="button" onClick={() => onPick(day)} className={`tap flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left hover:bg-paper-deep ${day === wanted ? "border-2 border-[#2F7D4F] bg-[#E3F2E7]" : "border-rule bg-white/70"}`}>
              <span className="w-40 shrink-0 text-lg font-semibold">
                {dayLabel(day, "long")}
                {day === wanted && <span className="block text-sm text-[#1E5C38]">🙋 Asked for this night</span>}
              </span>
              <span className="min-w-0 flex-1 truncate text-ink-soft">{plan[day]?.length ? `Adds to: ${plan[day].map((d) => d.title).join(" + ")}` : "Free"}</span>
            </button>
          </li>
        ))}
      </ul>
  );
  return inPage
    ? <PageSheet heading={heading} onClose={onClose}>{list}</PageSheet>
    : <Sheet heading={heading} onClose={onClose}>{list}</Sheet>;
}
