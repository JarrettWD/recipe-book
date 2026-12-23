/*
 * "Nomi asked for Beef Stew 🍲": when a kid asks for something, the Owner's and Editors' phones that have
 * notifications on are told (a watch shows the phone's notifications too). Tapping it opens the Requests page.
 * The database puts each request on a list (request_pings) and calls timer-push straight away; the
 * every-minute job sends any that were missed. claim_request_pings hands each one out only once at a time.
 */
// deno-lint-ignore-file no-explicit-any
import { sendPush, type PushSubscriptionJSON, type Vapid } from "./webpush.ts";

export interface Ping {
  id: string;
  household_id: string;
  requester_name: string;
  what: string | null;
  country: string | null;
  note: string | null;
  /** The night they'd like, "2026-12-25"; empty for any night */
  wanted_day?: string | null;
}

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** " for Fri 25" (the date is already the family's own day, so no time zone is applied) */
function forNight(day: string | null | undefined): string {
  if (!day) return "";
  const d = new Date(`${day}T00:00:00Z`);
  return ` for ${d.toLocaleDateString("en", { weekday: "short", timeZone: "UTC" })} ${d.getUTCDate()}`;
}

/** What the notification says. */
export function pingText(p: Pick<Ping, "requester_name" | "what" | "country" | "note" | "wanted_day">): { title: string; body: string } {
  const who = p.requester_name.trim() || "Someone";
  const dish = p.what ? p.what.slice(0, 80) : null;
  const night = forNight(p.wanted_day);
  if (p.country) {
    const theme = `${countryName(p.country)} night`;
    const an = /^[AEIOU]/i.test(theme) && !/^(Uni|Ukr|Uru|Eu)/i.test(theme) ? "an" : "a";
    return { title: `${who} asked for ${an} ${theme}${night} 🌍`, body: dish ? `With ${dish}. Tap to see it.` : "Tap to see it." };
  }
  return {
    title: `${who} asked for ${dish ?? "a dinner"}${night} 🍲`,
    body: p.note ? `“${p.note.slice(0, 200)}”` : "Tap to see it.",
  };
}

export async function requestPings(db: any, vapid: Vapid): Promise<string[]> {
  const { data, error } = await db.rpc("claim_request_pings");
  if (error) return [`requests: couldn't read the list: ${error.message}`];
  const out: string[] = [];
  for (const ping of (data ?? []) as Ping[]) {
    const { data: phones, error: phonesErr } = await db
      .from("push_devices")
      .select("endpoint, subscription, profiles!inner(household_id, role)")
      .eq("reminders", true)
      .eq("profiles.household_id", ping.household_id)
      .in("profiles.role", ["owner", "editor"]);
    if (phonesErr) {
      out.push(`request ${ping.id}: couldn't read the phones: ${phonesErr.message}`);
      continue; // tried once more by the next run
    }
    const message = { kind: "reminder", id: `request-${ping.id}`, ...pingText(ping), url: "/recipe-book/requests" };
    let sent = 0;
    for (const d of (phones ?? []) as { endpoint: string; subscription: PushSubscriptionJSON }[]) {
      try {
        const r = await sendPush(d.subscription, message, vapid, 4 * 3600);
        if (r.gone) await db.from("push_devices").delete().eq("endpoint", d.endpoint);
        if (r.ok) sent++;
        else out.push(`request ${ping.id}: push service said ${r.status} ${r.detail}`);
      } catch (e) {
        out.push(`request ${ping.id}: failed: ${(e as Error).message}`);
      }
    }
    // Done once a phone has it, or when there's no phone to tell.
    if (sent || !phones?.length) await db.from("request_pings").update({ sent_at: new Date().toISOString() }).eq("id", ping.id);
    out.push(`request ${ping.id}: sent to ${sent} of ${phones?.length ?? 0} phones`);
  }
  return out;
}
