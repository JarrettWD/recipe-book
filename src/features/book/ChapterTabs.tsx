import { Link } from "react-router";
import type { Chapter } from "../../lib/types";
import { DungeonDoorIcon } from "../../components/DungeonDoorIcon";

/** True when a #RRGGBB colour is dark enough to need light text on top. */
function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}

interface Props {
  chapters: Chapter[];
  /** first page index for each chapter id that has recipes */
  firstPage: Map<string, number>;
  activeChapterId: string | null;
  onSelect: (pageIndex: number) => void;
}

/** Phones and tablet portrait: a horizontal strip of chips under the header. */
export function ChapterChips({ chapters, firstPage, activeChapterId, onSelect }: Props) {
  return (
    <nav aria-label="Chapters" className="no-scrollbar flex shrink-0 gap-2 overflow-x-auto border-b border-rule bg-paper px-3 py-2">
      {chapters.map((c) => {
        const page = firstPage.get(c.id);
        const active = c.id === activeChapterId;
        return (
          <button
            key={c.id}
            type="button"
            disabled={page == null}
            onClick={() => page != null && onSelect(page)}
            aria-current={active ? "true" : undefined}
            className={`tap shrink-0 rounded-full border px-4 text-base font-semibold whitespace-nowrap transition-colors disabled:opacity-40 ${
              active ? "border-ink bg-ink text-paper" : "border-rule bg-paper-deep/60 text-ink"
            }`}
          >
            <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full" style={{ background: c.colour }} />
            {c.name}
          </button>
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
export function ChapterEdgeTabs({ chapters, firstPage, activeChapterId, onSelect }: Props) {
  return (
    <nav aria-label="Chapters" className="flex min-h-0 w-40 shrink-0 flex-col gap-1.5 overflow-y-auto py-2">
      {chapters.map((c) => {
        const page = firstPage.get(c.id);
        const active = c.id === activeChapterId;
        return (
          <button
            key={c.id}
            type="button"
            disabled={page == null}
            onClick={() => page != null && onSelect(page)}
            aria-current={active ? "true" : undefined}
            className={`tap rounded-r-xl py-2 pr-3 pl-4 text-left text-base leading-tight font-semibold shadow-sm transition-all disabled:opacity-40 ${
              active ? "translate-x-0 ring-2 ring-ink" : "-translate-x-1.5 hover:translate-x-0"
            }`}
            style={{ background: c.colour, color: isDark(c.colour) ? "#FBF6EC" : "#2A211C" }}
          >
            {c.name}
          </button>
        );
      })}
      <Link
        to="/dungeon"
        aria-label="The Dungeon: recipes sent away"
        className="tap mt-2 flex -translate-x-1.5 items-center gap-2 rounded-r-xl border border-l-0 border-dashed border-[#4A3F5C]/50 bg-paper/60 py-2 pr-3 pl-4 text-base font-semibold text-[#4A3F5C] transition-all hover:translate-x-0"
      >
        <DungeonDoorIcon className="size-5" />
        Dungeon
      </Link>
    </nav>
  );
}