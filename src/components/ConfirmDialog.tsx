import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface Props {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** Red confirm button for things that can't be undone. */
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  /** Called when the dialog closes without confirming (Cancel, Escape). */
  onCancel: () => void;
}

/** A big-button "Are you sure?" pop-up, rendered on top of everything with the native <dialog>. */
export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = "Cancel", danger, busy, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl bg-paper p-5 text-ink shadow-xl backdrop:bg-ink/50"
    >
      <h2 id={titleId} className="font-display text-2xl font-semibold text-balance">{title}</h2>
      <div className="mt-2 space-y-2 text-ink-soft">{children}</div>
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className="btn-ghost text-lg" disabled={busy} onClick={onCancel} autoFocus>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={`btn text-lg text-paper ${danger ? "bg-[#B42318] hover:bg-[#912018]" : "bg-accent hover:bg-[#8d3b18]"}`}
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
