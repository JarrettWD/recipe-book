import { supabase } from "./supabase";
import { isVideoLink, tidyLink, tidySourceName } from "./sourceSite";

/**
 * A recipe's credit is one row of recipe_sources with kind "url": its link (or none), and its name as
 * `source_name` inside raw_extraction (empty: the site's own name is shown). A second such row can hold its video.
 */
export interface SourceDraft {
  name: string;
  link: string;
}

export interface SourceRow {
  id: string;
  url: string | null;
  raw_extraction: Record<string, unknown> | null;
}

/** The row that holds the credit: the page before its video. */
export const mainSource = (rows: SourceRow[]): SourceRow | undefined => rows.find((r) => !isVideoLink(r.url)) ?? rows[0];

export async function loadSource(recipeId: string): Promise<SourceRow[]> {
  const { data, error } = await supabase.from("recipe_sources").select("id, url, raw_extraction").eq("recipe_id", recipeId).eq("kind", "url").order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as SourceRow[];
}

export function draftOf(row: SourceRow | undefined): SourceDraft {
  const name = row?.raw_extraction?.source_name;
  return { name: typeof name === "string" ? name : "", link: row?.url ?? "" };
}

/** The new row for a credit (without recipe_id); null when there's nothing to credit. */
export function sourceRow(d: SourceDraft) {
  const name = tidySourceName(d.name);
  const url = tidyLink(d.link);
  return name || url ? { kind: "url", url, raw_extraction: name ? { source_name: name } : null } : null;
}

/** Saves a changed credit. With name and link both empty the credit goes, its video link too. */
export async function saveSource(recipeId: string, d: SourceDraft): Promise<void> {
  const rows = await loadSource(recipeId); // as they are now, so trying again never adds a second one
  const row = sourceRow(d);
  const main = mainSource(rows);
  if (!row && !rows.length) return;
  const table = supabase.from("recipe_sources");
  const { error } = !row
    ? await table.delete().in("id", rows.map((r) => r.id))
    : main
      // .select().single() fails if no row was changed, e.g. when not allowed.
      ? await table.update({ url: row.url, raw_extraction: { ...main.raw_extraction, source_name: row.raw_extraction?.source_name ?? null } }).eq("id", main.id).select("id").single()
      : await table.insert({ ...row, recipe_id: recipeId });
  if (error) throw new Error(error.message);
}
