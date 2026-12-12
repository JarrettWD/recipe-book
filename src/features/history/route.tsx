import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import { pickableChapters } from "../../lib/chapters";
import { ingredientLine } from "../../lib/format";
import type { Chapter, RecipeRow, RecipeVersion } from "../../lib/types";
import { ConfirmDialog } from "../../components/ConfirmDialog";

/*
 * Every time a recipe is saved, the database keeps a copy of how it looked before (recipe_versions).
 * Version n's row is stamped with the edit that REPLACED it, so who saved version n itself is the
 * person behind the edit before it (or whoever created the recipe, for version 1).
 */

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The parts of a recipe a restore puts back, with friendly names for "what's different". */
const FIELDS = [
  ["title", "title"],
  ["chapter_id", "chapter"],
  ["servings", "servings"],
  ["prep_min", "prep time"],
  ["cook_min", "cook time"],
  ["total_min", "total time"],
  ["ingredients", "ingredients"],
  ["steps", "method"],
  ["notes", "notes"],
  ["tags", "tags"],
] as const;

export function Component() {
  const { id } = useParams();
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState<RecipeRow | null>(null);
  const [versions, setVersions] = useState<RecipeVersion[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<RecipeVersion | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const [r, v, p, ch] = await Promise.all([
        supabase.from("recipes").select("*").eq("id", id!).maybeSingle(),
        supabase.from("recipe_versions").select("id, version_n, changed_at, changed_by, snapshot").eq("recipe_id", id!).order("version_n", { ascending: false }),
        supabase.from("profiles").select("id, display_name"),
        supabase.from("chapters").select("*"),
      ]);
      const err = r.error ?? v.error ?? p.error ?? ch.error;
      if (err) return setError(err.message);
      if (!r.data) return setError("That recipe isn't in the book any more.");
      setCurrent(r.data as RecipeRow);
      setVersions((v.data ?? []) as RecipeVersion[]);
      setNames(Object.fromEntries(((p.data ?? []) as { id: string; display_name: string }[]).map((x) => [x.id, x.display_name])));
      setChapters((ch.data ?? []) as Chapter[]);
    })();
  }, [id]);

  if (error) return <p role="alert" className="p-6 text-accent">{error}</p>;
  if (!current) return <p className="p-6 text-ink-soft">Opening the history…</p>;

  const editor = canEdit(profile);
  const who = (pid: string | null | undefined) => (pid ? names[pid] ?? "someone" : "an automatic change");
  const byVersion = new Map(versions.map((v) => [v.version_n, v]));
  /** Who saved the content of version n: the person behind the edit before it, or the recipe's creator. */
  const savedBy = (n: number, snap: RecipeRow) => (n === 1 ? snap.created_by : byVersion.get(n - 1)?.changed_by);
  const latest = versions[0];
  const chapterName = (cid: string | null) => chapters.find((c) => c.id === cid)?.name ?? "No chapter";

  async function restore(v: RecipeVersion) {
    const s = v.snapshot;
    // Put back an old chapter only if it still exists and can hold recipes (not Family Favourites).
    const chapterOk = s.chapter_id == null || pickableChapters(chapters).some((c) => c.id === s.chapter_id);
    const row = {
      title: s.title,
      servings: s.servings,
      prep_min: s.prep_min,
      cook_min: s.cook_min,
      total_min: s.total_min,
      ingredients: s.ingredients ?? [],
      steps: s.steps ?? [],
      notes: s.notes,
      tags: s.tags ?? [],
      chapter_id: chapterOk ? s.chapter_id : current!.chapter_id,
    };
    setBusy(true);
    const { error } = await supabase.from("recipes").update(row).eq("id", current!.id).select("id").single();
    setBusy(false);
    if (error) {
      setRestoring(null);
      return setError(`Couldn't restore: ${error.message}`);
    }
    navigate(`/book/${current!.id}`);
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-3xl font-semibold">History</h2>
        <Link to={editor ? `/recipe/${current.id}/edit` : `/book/${current.id}`} className="btn-ghost">
          {editor ? "Back to editing" : "Back to the recipe"}
        </Link>
      </div>
      <p className="mt-1 font-display text-xl">{current.title}</p>
      <p className="mt-1 text-sm text-ink-soft">
        Every save keeps the version before it. Restoring an old version keeps today's version here too, so you can always switch back.
      </p>

      <ol className="mt-6 space-y-3">
        <li className="rounded-xl border-2 border-accent/60 bg-white/50 p-4">
          <p className="text-sm font-semibold tracking-wider text-accent uppercase">Current version</p>
          <p className="mt-1 text-lg font-semibold">
            Saved {when.format(new Date(current.updated_at ?? current.created_at))}
          </p>
          <p className="text-ink-soft">by {who(latest ? latest.changed_by : current.created_by)}</p>
        </li>

        {versions.length === 0 && (
          <li className="rounded-xl border border-dashed border-rule p-4 text-ink-soft">
            No earlier versions yet. Each time you save an edit, the version before it is kept here.
          </li>
        )}

        {versions.map((v) => {
          const s = v.snapshot;
          const diffs = FIELDS.filter(([k]) => JSON.stringify(s[k] ?? null) !== JSON.stringify(current[k] ?? null)).map(([, label]) => label);
          return (
            <li key={v.id} className="rounded-xl border border-rule bg-white/40 p-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="mr-auto min-w-0">
                  <p className="text-sm font-semibold tracking-wider text-ink-soft uppercase">Version {v.version_n}</p>
                  <p className="mt-1 text-lg font-semibold">
                    Saved {when.format(new Date(s.updated_at ?? s.created_at))}
                  </p>
                  <p className="text-ink-soft">
                    by {who(savedBy(v.version_n, s))} · replaced {when.format(new Date(v.changed_at))} by {who(v.changed_by)}
                  </p>
                  <p className="mt-2 text-sm">
                    {diffs.length ? (
                      <>Different from now: <strong className="font-semibold">{diffs.join(", ")}</strong></>
                    ) : (
                      <span className="text-ink-soft">Same as the current version</span>
                    )}
                  </p>
                </div>
                {editor && (
                  <button type="button" className="btn-primary" disabled={diffs.length === 0} onClick={() => setRestoring(v)}>
                    Restore this version
                  </button>
                )}
              </div>

              <details className="mt-3 rounded-lg bg-paper-deep/50">
                <summary className="tap flex cursor-pointer items-center px-3 font-semibold text-accent">Show this version</summary>
                <div className="space-y-3 px-3 pb-3">
                  <p>
                    <strong className="font-display text-lg">{s.title}</strong>
                    <span className="text-ink-soft"> · {chapterName(s.chapter_id)}</span>
                  </p>
                  <div>
                    <p className="label">Ingredients</p>
                    <ul className="space-y-1">
                      {(s.ingredients ?? []).map((ing, i) => {
                        const { amount, item, prep } = ingredientLine(ing);
                        return (
                          <li key={i}>
                            <span className="font-semibold text-accent">{amount}</span> {item}
                            {prep && <span className="text-ink-soft">, {prep}</span>}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                  <div>
                    <p className="label">Method</p>
                    <ol className="list-decimal space-y-1 pl-5">
                      {(s.steps ?? []).map((st, i) => <li key={i}>{st.text}</li>)}
                    </ol>
                  </div>
                  {s.notes && (
                    <div>
                      <p className="label">Notes</p>
                      <p className="whitespace-pre-line">{s.notes}</p>
                    </div>
                  )}
                </div>
              </details>
            </li>
          );
        })}
      </ol>

      {restoring && (
        <ConfirmDialog
          title={`Restore version ${restoring.version_n}?`}
          confirmLabel="Restore"
          busy={busy}
          onConfirm={() => restore(restoring)}
          onCancel={() => setRestoring(null)}
        >
          <p>The recipe goes back to how it was in version {restoring.version_n}. Ratings aren't affected.</p>
          <p>Today's version is kept in the history, so you can switch back.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
