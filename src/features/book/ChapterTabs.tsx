import type { ReactNode } from "react";
import { Link } from "react-router";
import { DungeonDoorIcon } from "../../components/DungeonDoorIcon";

/** True when a #RRGGBB colour is dark enough to need light text on top. */
function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}

/** One entry in the book's table of contents: a chapter, or (Cuisine view) a country. */
export interface Section {
  id: string;
  label: string;
  colour: string;
  /** Cuisine view: the continent it sits under ("Asia"); a heading shows where the group changes */
  group?: string;
  /** First page index, or undefined when the section has no recipes */
  page: number | undefined;
}

export type Arrangement = "chapters" | "cuisine";

interface Props {
  sections: Section[];
  activeId: string | null;
  onSelect: (pageIndex: number) => void;
  /** "Chapters" or "Countries", for screen readers */
  label: string;
  /** The Chapters / Cuisine switch, shown first */
  lead?: ReactNode;
}

/** "📚 Chapters" or "🌍 Cuisine": how the book is arranged (recipes keep their chapter either way). */
export function ArrangeToggle({ value, onChange, stacked = false }: { value: Arrangement; onChange: (a: Arrangement) => void; stacked?: boolean }) {
  const opts: [Arrangement, string, string][] = [["chapters", "📚", "Chapters"], ["cuisine", "🌍", "Cuisine"]];
  return (
    <div role="radiogroup" aria-label="Arrange the book by"
      className={`flex shrink-0 rounded-full border border-ink/20 bg-paper p-1 shadow-sm ${stacked ? "mx-1 flex-col rounded-2xl" : ""}`}>
      {opts.map(([v, icon, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`tap flex items-center justify-center gap-1.5 rounded-full px-3 text-base font-semibold whitespace-nowrap ${stacked ? "rounded-xl" : ""} ${
            value === v ? "bg-ink text-paper" : "text-ink hover:bg-paper-deep"
          }`}>
          <span aria-hidden>{icon}</span>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Phones and tablet portrait: a horizontal strip of chips under the header. */
export function ChapterChips({ sections, activeId, onSelect, label, lead }: Props) {
  return (
    <nav data-sheet-below aria-label={label} className="no-scrollbar flex shrink-0 items-center gap-2 overflow-x-auto border-b border-rule bg-paper px-3 py-2">
      {lead && <div className="shrink-0 pr-1">{lead}</div>}
      {sections.map((s, i) => {
        const active = s.id === activeId;
        const newGroup = s.group && s.group !== sections[i - 1]?.group;
        return (
          <span key={s.id} className="flex shrink-0 items-center gap-2">
            {newGroup && <span className="pl-1 text-xs font-bold tracking-[0.15em] whitespace-nowrap text-ink-soft uppercase">{s.group}</span>}
            <button
              type="button"
              disabled={s.page == null}
              onClick={() => s.page != null && onSelect(s.page)}
              aria-current={active ? "true" : undefined}
              aria-label={s.group ? `${s.label}, ${s.group}` : undefined}
              className={`tap shrink-0 rounded-full border px-4 text-base font-semibold whitespace-nowrap transition-colors disabled:opacity-40 ${
                active ? "border-ink bg-ink text-paper" : "border-rule bg-paper-deep/60 text-ink"
              }`}
            >
              <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full" style={{ background: s.colour }} />
              {s.label}
            </button>
          </span>
        );
      })}
      <Link
        to="/dungeon"
        aria-label="The Dungeon: recipes sent away"
        className="tap flex shrink-0 items-center gap-1.5 rounded-full border border-dashed border-[#4A3F5C]/50 px-4 text-base font-semibold whitespace-nowrap text-[#4A3F5C]"
      >
        <DungeonDoorIcon className="size-5" />
        Dungeon
      </Link>
    </nav>
  );
}

/** Tablet landscape / desktop: tabs down the right edge of the book. */
export function ChapterEdgeTabs({ sections, activeId, onSelect, label, lead }: Props) {
  return (
    <div className="flex min-h-0 flex-col gap-2">
      {lead}
      <nav aria-label={label} className="no-scrollbar flex min-h-0 w-40 flex-col gap-0.5 overflow-y-auto py-1 [@media(max-height:850px)]:gap-0">
        {sections.map((s, i) => {
          const active = s.id === activeId;
          const newGroup = s.group && s.group !== sections[i - 1]?.group;
          return (
            <div key={s.id} className="flex shrink-0 flex-col gap-1.5">
              {newGroup && <p className="mt-1 pl-2 text-xs font-bold tracking-[0.15em] text-ink-soft uppercase">{s.group}</p>}
              <button
                type="button"
                disabled={s.page == null}
                onClick={() => s.page != null && onSelect(s.page)}
                aria-current={active ? "true" : undefined}
                aria-label={s.group ? `${s.label}, ${s.group}` : undefined}
                className={`tap rounded-r-xl py-0.5 pr-3 pl-4 text-left text-base leading-tight font-semibold shadow-sm transition-all disabled:opacity-40 ${
                  active ? "translate-x-0 ring-2 ring-ink" : "-translate-x-1.5 hover:translate-x-0"
                }`}
                style={{ background: s.colour, color: isDark(s.colour) ? "#FBF6EC" : "#2A211C" }}
              >
                {s.label}
              </button>
            </div>
          );
        })}
        <Link
          to="/dungeon"
          aria-label="The Dungeon: recipes sent away"
          className="tap mt-1 flex shrink-0 -translate-x-1.5 [@media(max-height:850px)]:mt-0 items-center gap-2 rounded-r-xl border border-l-0 border-dashed border-[#4A3F5C]/50 bg-paper/60 py-2 pr-3 pl-4 text-base font-semibold text-[#4A3F5C] transition-all hover:translate-x-0"
        >
          <DungeonDoorIcon className="size-5" />
          Dungeon
        </Link>
      </nav>
    </div>
  );
}
