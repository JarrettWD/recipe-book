import { cleanWeeknightTags, minutesNeeded, QUICK_MAX_MINUTES, WEEKNIGHT_TAGS, type WeeknightTag } from "../lib/weeknight";

/*
 * ⚡ Quick, 🍲 Slow cooker, ❄️ Make-ahead: bright badges, the on/off chips on Edit and the import
 * review, and the filter chips on search and the meal plan picker.
 */

/** Bright, easy-to-spot colours for each tag. */
export const WEEKNIGHT_STYLE: Record<WeeknightTag, string> = {
  quick: "border-[#E0A800] bg-[#FFE45C] text-[#4A3500]",
  slow_cooker: "border-[#EA6A1F] bg-[#FFD3B0] text-[#6B2507]",
  make_ahead: "border-[#1D9BD8] bg-[#CDEEFF] text-[#0B3E5E]",
};

export function WeeknightBadges({ tags, size = "md", className = "" }: { tags: string[] | null | undefined; size?: "sm" | "md" | "lg"; className?: string }) {
  const keys = cleanWeeknightTags(tags);
  if (!keys.length) return null;
  const pad = size === "sm" ? "px-2 text-xs leading-5" : size === "lg" ? "px-3 py-0.5 text-base" : "px-2.5 text-sm leading-6";
  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
      {WEEKNIGHT_TAGS.filter((t) => keys.includes(t.key)).map((t) => (
        <span key={t.key} title={t.hint} className={`inline-flex items-center gap-1 rounded-full border-2 font-bold whitespace-nowrap ${pad} ${WEEKNIGHT_STYLE[t.key]}`}>
          <span aria-hidden>{t.emoji}</span>
          {t.label}
        </span>
      ))}
    </span>
  );
}

/** On/off chips for Owner and Editor (Edit and the import review). */
export function WeeknightPicker({ value, onChange, times }: {
  value: string[];
  onChange: (tags: WeeknightTag[]) => void;
  times?: { prep_min: number | null; cook_min: number | null; total_min: number | null };
}) {
  const on = cleanWeeknightTags(value);
  const min = times ? minutesNeeded(times) : null;
  const quickHint =
    min === null ? null
      : min <= QUICK_MAX_MINUTES && !on.includes("quick") ? `The times add up to ${min} min, so ⚡ Quick fits.`
      : min > QUICK_MAX_MINUTES && on.includes("quick") ? `The times add up to ${min} min (Quick is ${QUICK_MAX_MINUTES} or less).`
      : null;
  return (
    <fieldset>
      <legend className="label">Busy weeknights</legend>
      <div className="flex flex-wrap gap-2">
        {WEEKNIGHT_TAGS.map((t) => {
          const pressed = on.includes(t.key);
          return (
            <button key={t.key} type="button" aria-pressed={pressed} title={t.hint}
              onClick={() => onChange(cleanWeeknightTags(pressed ? on.filter((k) => k !== t.key) : [...on, t.key]))}
              className={`tap inline-flex items-center gap-1.5 rounded-full border-2 px-4 text-base font-bold ${
                pressed ? WEEKNIGHT_STYLE[t.key] : "border-rule bg-white/70 text-ink-soft hover:bg-paper-deep"
              }`}>
              <span aria-hidden>{pressed ? "✓" : t.emoji}</span>
              {t.label}
            </button>
          );
        })}
      </div>
      {quickHint && <p className="mt-1.5 text-sm text-ink-soft">{quickHint}</p>}
    </fieldset>
  );
}

/** One filter at a time; tap it again to show everything. */
export function WeeknightFilter({ value, onChange, keys = ["quick", "slow_cooker", "make_ahead"], scroll = false, className = "" }: {
  value: WeeknightTag | null;
  onChange: (v: WeeknightTag | null) => void;
  keys?: WeeknightTag[];
  /** One row that scrolls sideways (phones), instead of wrapping */
  scroll?: boolean;
  className?: string;
}) {
  return (
    <div role="group" aria-label="Busy weeknight filter"
      className={`flex gap-2 ${scroll ? "overflow-x-auto [scrollbar-width:none]" : "flex-wrap"} ${className}`}>
      {WEEKNIGHT_TAGS.filter((t) => keys.includes(t.key)).map((t) => {
        const pressed = value === t.key;
        return (
          <button key={t.key} type="button" aria-pressed={pressed} onClick={() => onChange(pressed ? null : t.key)}
            className={`tap inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 px-4 text-base font-bold whitespace-nowrap ${
              pressed ? WEEKNIGHT_STYLE[t.key] : "border-rule bg-white/70 hover:bg-paper-deep"
            }`}>
            <span aria-hidden>{t.emoji}</span>
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

/** Does this recipe have the chosen tag? (No filter: yes.) */
export const hasWeeknight = (tags: string[] | null | undefined, want: WeeknightTag | null) => !want || (tags ?? []).includes(want);
