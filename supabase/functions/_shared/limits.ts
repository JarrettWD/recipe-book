// Daily limits (households table: import_daily_limit and the others). "Today" is the family's saved time
// zone, worked out in the database, so a phone's clock or time zone can't change it.
// deno-lint-ignore-file no-explicit-any

export type Kind = "import" | "pdf_recipe" | "origin" | "tagging" | "fact";

/** Counts one use today. The check and the count are one step in the database, so a rush can't slip past. */
export async function takeDaily(admin: any, household: string, kind: Kind): Promise<{ allowed: boolean; used: number; limit: number }> {
  const { data, error } = await admin.rpc("take_daily", { p_household: household, p_kind: kind }).single();
  if (error) throw new Error(`Couldn't check today's limit: ${error.message}`);
  return { allowed: data.allowed, used: data.used, limit: data.daily_limit };
}

/** Today's date (yyyy-mm-dd) where the family lives. */
export async function householdDay(admin: any, household: string): Promise<string> {
  const { data, error } = await admin.rpc("household_day", { p_household: household });
  if (error || !data) throw new Error(`Couldn't work out today's date: ${error?.message ?? "no answer"}`);
  return data as string;
}
