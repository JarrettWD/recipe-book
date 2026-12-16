/*
 * timer-push: sends Cook mode alarms to locked phones and closed apps.
 *
 * Called every minute by the "timer-push" pg_cron job (supabase/migrations/20261214000000_timer_push.sql),
 * which sends the x-timer-secret header; anyone else gets 401. Each call looks one minute ahead, waits
 * until each alarm or 2-minute heads-up is due, checks the timer is still running (not paused, cancelled
 * or finished in the app, which delete its row) and sends a Web Push to the phone that started it. The phone
 * must be one saved for that person (push_devices) at a real notification service, and the recipe must be in
 * their own household's book; otherwise nothing is sent.
 * It also sends the morning slow-cooker reminders (cooker.ts) and "Nomi asked for…" (requests.ts). When a kid
 * asks for something, the database calls this straight away with { only: "requests" }.
 *
 * Secrets (Edge Functions -> Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and optionally VAPID_SUBJECT.
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
 */
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { sendPush, type PushSubscriptionJSON, type Vapid } from "./webpush.ts";
import { cookerReminders } from "./cooker.ts";
import { requestPings } from "./requests.ts";

const LOOK_AHEAD_MS = 62_000; // the next call comes in a minute; a little overlap is safe (rows are claimed)
const HEADS_UP_MS = 2 * 60_000;

interface Step { n: number; text: string }
interface Row {
  id: string;
  recipe_id: string;
  step_n: number | null;
  user_id: string;
  ends_at: string;
  early_warning_min: number | null;
  push_subscription: PushSubscriptionJSON | null;
  label: string;
  heads_up_sent_at: string | null;
  recipes: { title: string; steps: Step[]; household_id: string } | null;
  profiles: { household_id: string } | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

function shortStep(text: string): string {
  const first = text.split(/[.;!?]/)[0].trim();
  const s = first.length > 60 ? `${first.slice(0, 58).trimEnd()}…` : first;
  return s.charAt(0).toLowerCase() + s.slice(1);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: allowed } = await db.rpc("timer_push_secret_ok", { secret: req.headers.get("x-timer-secret") ?? "" });
  if (allowed !== true) return new Response("Not allowed", { status: 401 });

  const vapid: Vapid = {
    publicKey: Deno.env.get("VAPID_PUBLIC_KEY") ?? "",
    privateKey: Deno.env.get("VAPID_PRIVATE_KEY") ?? "",
    subject: Deno.env.get("VAPID_SUBJECT") || "https://jarrettwd.github.io/recipe-book/",
  };
  if (!vapid.publicKey || !vapid.privateKey) {
    console.error("VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY secrets are missing");
    return new Response("VAPID keys missing", { status: 500 });
  }

  const pings = requestPings(db, vapid).catch((e) => [`requests failed: ${(e as Error).message}`]);
  const body = await req.json().catch(() => null);
  if (body?.only === "requests") {
    const sent = await pings;
    sent.forEach((r) => console.log(r));
    return Response.json({ requests: sent });
  }

  const start = Date.now();
  // Slow-cooker reminders run alongside the timers (which may wait up to a minute).
  const reminders = cookerReminders(db, vapid).catch((e) => [`reminders failed: ${(e as Error).message}`]);
  const horizon = new Date(start + LOOK_AHEAD_MS + HEADS_UP_MS).toISOString();

  // Tidy up: old finished rows, and any stuck half-way.
  await db.from("active_timers").delete().in("status", ["fired", "cancelled"]).lt("ends_at", new Date(start - 24 * 3600_000).toISOString());
  await db.from("active_timers").update({ status: "fired" }).eq("status", "sending").lt("ends_at", new Date(start - 10 * 60_000).toISOString());

  const { data, error } = await db
    .from("active_timers")
    .select("id,recipe_id,step_n,user_id,ends_at,early_warning_min,push_subscription,label,heads_up_sent_at,recipes(title,steps,household_id),profiles(household_id)")
    .eq("status", "running")
    .not("push_subscription", "is", null)
    .lte("ends_at", horizon);
  if (error) {
    console.error("Couldn't read timers:", error.message);
    [...(await reminders), ...(await pings)].forEach((r) => console.log(r));
    return new Response(error.message, { status: 500 });
  }

  type Job = { at: number; kind: "done" | "heads-up"; row: Row };
  const jobs: Job[] = [];
  for (const row of (data ?? []) as unknown as Row[]) {
    const ends = Date.parse(row.ends_at);
    if (ends <= start + LOOK_AHEAD_MS) jobs.push({ at: ends, kind: "done", row });
    else if (row.early_warning_min && !row.heads_up_sent_at) {
      const at = ends - row.early_warning_min * 60_000;
      if (at <= start + LOOK_AHEAD_MS) jobs.push({ at, kind: "heads-up", row });
    }
  }
  jobs.sort((a, b) => a.at - b.at);

  const results = await Promise.all(jobs.map(async ({ at, kind, row }) => {
    await sleep(at - Date.now());
    // Claim it, only if nothing changed while we waited (paused/cancelled/finished rows are deleted,
    // +1 min changes ends_at). Claiming also stops two overlapping calls sending it twice.
    const claim =
      kind === "done"
        ? db.from("active_timers").update({ status: "sending" }).eq("id", row.id).eq("status", "running").eq("ends_at", row.ends_at)
        : db.from("active_timers").update({ heads_up_sent_at: new Date().toISOString() }).eq("id", row.id).eq("status", "running")
            .eq("ends_at", row.ends_at).is("heads_up_sent_at", null);
    const { data: claimed } = await claim.select("id");
    if (!claimed?.length) return `${row.id} ${kind}: skipped (changed or already sent)`;

    const finish = async (outcome: string) => {
      if (kind === "done") await db.from("active_timers").update({ status: "fired", fired_at: new Date().toISOString() }).eq("id", row.id);
      return `${row.id} ${kind}: ${outcome}`;
    };
    if (!row.recipes || !row.profiles || row.recipes.household_id !== row.profiles.household_id) return finish("not sent: that recipe isn't in their book");
    // The address as it was saved for this person, not the one sent along with the timer.
    const { data: phone, error: phoneErr } = await db.from("push_devices").select("subscription")
      .eq("endpoint", row.push_subscription?.endpoint ?? "").eq("profile_id", row.user_id).maybeSingle();
    if (!phone) return finish(`not sent: ${phoneErr ? `couldn't look up the phone (${phoneErr.message})` : "that phone isn't saved for them"}`);
    const address = phone.subscription as PushSubscriptionJSON;

    const steps = row.recipes?.steps ?? [];
    const idx = row.step_n != null ? steps.findIndex((s) => s.n === row.step_n) : -1;
    const next = idx >= 0 ? steps[idx + 1] : undefined;
    const recipeTitle = row.recipes?.title ?? "Recipe";
    const message =
      kind === "done"
        ? {
            kind,
            timerId: row.id,
            title: next ? `⏰ Time for step ${next.n}` : "⏰ Time's up!",
            body: next ? `${shortStep(next.text)}. (${row.label} is done.)` : `${recipeTitle}: ${row.label} is done.`,
            url: `/recipe-book/cook/${row.recipe_id}${next || row.step_n != null ? `?step=${next?.n ?? row.step_n}` : ""}`,
          }
        : {
            kind,
            timerId: row.id,
            title: "⏳ 2 minutes left",
            body: `${recipeTitle}: ${row.label}`,
            url: `/recipe-book/cook/${row.recipe_id}${row.step_n != null ? `?step=${row.step_n}` : ""}`,
          };

    let outcome: string;
    try {
      const r = await sendPush(address, message, vapid, kind === "done" ? 3600 : 120);
      if (r.gone) {
        // That phone turned notifications off or reinstalled: forget its subscription everywhere.
        await db.from("active_timers").update({ push_subscription: null }).eq("user_id", row.user_id)
          .eq("push_subscription->>endpoint", address.endpoint);
        await db.from("push_devices").delete().eq("endpoint", address.endpoint);
      }
      outcome = r.ok ? "sent" : `push service said ${r.status} ${r.detail}`;
    } catch (e) {
      outcome = `failed: ${(e as Error).message}`;
    }
    return finish(outcome);
  }));

  const reminded = [...(await reminders), ...(await pings)];
  [...results, ...reminded].forEach((r) => console.log(r));
  return Response.json({ checked: data?.length ?? 0, results, reminders: reminded });
});
