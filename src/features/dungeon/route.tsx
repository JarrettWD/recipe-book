import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { Chapter, RecipeRow } from "../../lib/types";
import { DungeonDoorIcon } from "../../components/DungeonDoorIcon";

/*
 * The Dungeon: recipes sent away from the book. Nothing about them is lost (ingredients, notes,
 * ratings, photos, history); they just stay out of the book until someone resurrects them.
 */

type Banished = Pick<RecipeRow, "id" | "title" | "chapter_id" | "dungeon_at" | "dungeon_reason" | "dungeon_by"> & {
  chapters: Pick<Chapter, "name" | "colour" | "auto"> | null;
};

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function Component() {
  const { profile } = useAuth();
  const editor = canEdit(profile);
  const [list, setList] = useState<Banished[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [back, setBack] = useState<Banished | null>(null);
  // From search: /dungeon?show=<id> scrolls to that recipe and rings it.
  const [params] = useSearchParams();
  const showId = params.get("show");

  useEffect(() => {
    if (!showId || !list) return;
    document.getElementById(`banished-${showId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [showId, list]);

  useEffect(() => {
    (async () => {
      const [r, p] = await Promise.all([
        supabase
          .from("recipes")
          .select("id, title, chapter_id, dungeon_at, dungeon_reason, dungeon_by, chapters(name, colour, auto)")
          .not("dungeon_at", "is", null)
          .order("dungeon_at", { ascending: false }),
        supabase.from("profiles").select("id, display_name"),
      ]);
      if (r.error || p.error) return setError((r.error ?? p.error)!.message);
      setList((r.data ?? []) as unknown as Banished[]);
      setNames(Object.fromEntries(((p.data ?? []) as { id: string; display_name: string }[]).map((x) => [x.id, x.display_name])));
    })();
  }, []);

  async function resurrect(b: Banished) {
    setBusyId(b.id);
    setError(null);
    const { error } = await supabase
      .from("recipes")
      .update({ dungeon_at: null, dungeon_reason: null, dungeon_by: null })
      .eq("id", b.id)
      .select("id")
      .single();
    setBusyId(null);
    if (error) return setError(`Couldn't resurrect “${b.title}”: ${error.message}`);
    setList((l) => l?.filter((x) => x.id !== b.id) ?? null);
    setBack(b);
  }

  /** Where Resurrect puts it: its own chapter, if it still has one it can live in. */
  const homeName = (b: Banished) => (b.chapters && !b.chapters.auto ? b.chapters.name : null);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-14 place-items-center rounded-2xl bg-[#4A3F5C] text-paper">
          <DungeonDoorIcon className="size-8" />
        </span>
        <div className="mr-auto">
          <h2 className="text-3xl font-semibold">The Dungeon</h2>
          <p className="text-ink-soft">Recipes sent away from the book. Everything about them is kept.</p>
        </div>
        <Link to="/book" className="btn-ghost">Back to the book</Link>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}

      {back && (
        <p role="status" className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-[#2F6B3A]/10 p-3 text-[#2F6B3A]">
          <span>
            <strong>“{back.title}”</strong> is back{homeName(back) ? ` in ${homeName(back)}` : " in the book"}.
          </span>
          <Link to={`/book/${back.id}`} className="tap inline-flex items-center font-semibold underline underline-offset-4">
            Open it
          </Link>
        </p>
      )}

      {list === null && !error && <p className="mt-6 text-ink-soft">Unlocking the Dungeon…</p>}

      {list?.length === 0 && (
        <div className="mt-8 rounded-2xl border-2 border-dashed border-rule p-8 text-center text-ink-soft">
          <p className="text-lg font-semibold text-ink">The Dungeon is empty.</p>
          <p className="mt-1">To send a recipe here, open it, tap Edit, then “Send to the Dungeon”.</p>
        </div>
      )}

      {!!list?.length && (
        <ul className="mt-6 space-y-3">
          {list.map((b) => (
            <li key={b.id} id={`banished-${b.id}`}
              className={`scroll-mt-20 rounded-2xl border bg-white/50 p-4 shadow-sm ${b.id === showId ? "border-[#4A3F5C] ring-4 ring-[#4A3F5C]/25" : "border-rule"}`}>
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-xl font-semibold">{b.title}</h3>
                  <p className="text-sm text-ink-soft">
                    Banished {day.format(new Date(b.dungeon_at!))}
                    {b.dungeon_by && names[b.dungeon_by] ? ` by ${names[b.dungeon_by]}` : ""}
                  </p>
                  {b.dungeon_reason ? (
                    <p className="mt-2 rounded-lg bg-[#4A3F5C]/8 px-3 py-2 text-ink">“{b.dungeon_reason}”</p>
                  ) : (
                    <p className="mt-2 text-sm text-ink-soft italic">No reason given.</p>
                  )}
                  <p className="mt-2 text-sm text-ink-soft">
                    {homeName(b) ? (
                      <>Goes back to <strong className="text-ink">{homeName(b)}</strong></>
                    ) : (
                      "Has no chapter — pick one with Edit after resurrecting."
                    )}
                  </p>
                </div>
                {editor && (
                  <div className="flex w-full flex-col gap-2 sm:w-auto">
                    <button type="button" className="btn-primary text-lg" disabled={busyId === b.id} onClick={() => resurrect(b)}>
                      {busyId === b.id ? "Resurrecting…" : "Resurrect"}
                    </button>
                    <Link to={`/recipe/${b.id}/edit`} className="btn-ghost" aria-label={`Edit ${b.title}`}>Edit</Link>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {!editor && !!list?.length && (
        <p className="mt-4 text-sm text-ink-soft">Only the book's owner or editors can resurrect recipes.</p>
      )}
    </div>
  );
}
