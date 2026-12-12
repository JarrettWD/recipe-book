import type { Chapter } from "../lib/types";

interface Props {
  /** Chapters a recipe can be filed in (already without Family Favourites). */
  chapters: Chapter[];
  /** Selected chapter id, "" for none. */
  value: string;
  onChange: (id: string) => void;
  /** Offer a "No chapter" choice (the edit screen does; adding a recipe doesn't). */
  allowNone?: boolean;
  /** Marks one chapter "Suggested" without choosing it. */
  suggestedId?: string;
  /** Visible name of the group, for screen readers. */
  label?: string;
  /** Red outline while a required choice is missing. */
  invalid?: boolean;
  /** id of a hint paragraph that explains the choice. */
  describedBy?: string;
}

/** Big tappable chapter buttons (one choice), used on the import and edit screens. */
export function ChapterPicker({ chapters, value, onChange, allowNone, suggestedId, label = "Chapter", invalid, describedBy }: Props) {
  const choices = allowNone ? [{ id: "", name: "No chapter", colour: "transparent" } as Chapter, ...chapters] : chapters;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-required={!allowNone || undefined}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className={`grid grid-cols-2 gap-2 rounded-2xl sm:grid-cols-3 ${invalid ? "p-2 ring-2 ring-[#B42318]" : ""}`}
    >
      {choices.map((c) => {
        const on = value === c.id;
        return (
          <button
            key={c.id || "none"}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(c.id)}
            className={`tap flex items-center gap-2 rounded-xl border-2 px-3 py-2 text-left font-semibold ${
              on ? "border-accent bg-accent/10 text-ink" : "border-rule bg-white/50 text-ink-soft hover:bg-paper-deep"
            }`}
          >
            <span aria-hidden className="pointer-events-none size-4 shrink-0 rounded-full border border-rule" style={{ background: c.colour }} />
            <span className="pointer-events-none min-w-0">
              {c.name}
              {c.id === suggestedId && c.id && (
                <span className="ml-1.5 inline-block rounded-full bg-[#2F6B3A]/10 px-2 text-xs font-semibold text-[#2F6B3A]">Suggested</span>
              )}
            </span>
            {on && <span aria-hidden className="pointer-events-none ml-auto text-accent">✓</span>}
          </button>
        );
      })}
    </div>
  );
}
