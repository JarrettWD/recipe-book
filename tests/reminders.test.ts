import { test } from "node:test";
import assert from "node:assert/strict";
import { b64url, pushAddressOk, sendPush, type Vapid } from "../supabase/functions/timer-push/webpush.ts";
import { cookerReminders } from "../supabase/functions/timer-push/cooker.ts";

test("only real notification services are phone addresses", () => {
  for (const a of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/Q", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-bl2p.notify.windows.com/w/?token=1"]) assert.ok(pushAddressOk(a), a);
  for (const a of ["https://evil.example/", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x", "https://fcm.googleapis.com@evil.example/x",
    "https://fcm.googleapis.com:99/x", "https://notify.windows.com.evil.example/", "https://evilpush.apple.com/", "https://127.0.0.1/", null]) assert.ok(!pushAddressOk(a), String(a));
});

async function keys() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  return { pub: b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))), priv: (await crypto.subtle.exportKey("jwk", pair.privateKey)).d! };
}
const phone = async (name: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
  keys: { p256dh: (await keys()).pub, auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
});

/** A pretend database with one stew on today's plan, and the same claim rule as claim_cooker_reminder. */
function fakeDb(phones: { endpoint: string }[]) {
  const log = new Map<string, { attempts: number; sent: boolean }>();
  const tables: Record<string, unknown[]> = {
    plan_settings: [{ household_id: "h", dinner_time: "23:59", time_zone: "UTC", remind_profiles: ["me"] }],
    // Cook time unknown: due from 7:00.
    meal_plan: [{ id: "meal", recipe_id: "r", recipes: { title: "Stew", cook_min: 24 * 60, total_min: null, weeknight_tags: ["slow_cooker"] } }],
    push_devices: phones.map((p) => ({ endpoint: p.endpoint, subscription: p })),
  };
  const query = (table: string) => {
    const eq: Record<string, string> = {};
    let update: object | null = null;
    const q: Record<string, unknown> = {
      then: (done: (r: unknown) => void) => {
        if (table === "cooker_reminders" && update) log.get(eq.endpoint)!.sent = "sent_at" in update;
        done({ data: tables[table] ?? [], error: null });
      },
    };
    for (const f of ["select", "neq", "not", "in", "delete"]) q[f] = () => q;
    q.eq = (k: string, v: string) => ((eq[k] = v), q);
    q.update = (u: object) => ((update = u), q);
    return q;
  };
  return {
    log,
    from: query,
    rpc: async (_: string, a: { p_endpoint: string }) => {
      const seen = log.get(a.p_endpoint);
      if (seen && (seen.sent || seen.attempts >= 2)) return { data: false, error: null };
      log.set(a.p_endpoint, { attempts: (seen?.attempts ?? 0) + 1, sent: false });
      return { data: true, error: null };
    },
  };
}

test("a reminder counts as sent only when it was, and a failed one is tried once more", async () => {
  const k = await keys();
  const vapid: Vapid = { publicKey: k.pub, privateKey: k.priv, subject: "https://example.com/" };
  const good = await phone("good"), bad = await phone("flaky"), dead = await phone("down");
  const db = fakeDb([good, bad, dead]);
  const tries: Record<string, number> = {};
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string) => {
    tries[u] = (tries[u] ?? 0) + 1;
    if (u === bad.endpoint && tries[u] === 1) throw new Error("no signal");
    return new Response(null, { status: u === dead.endpoint ? 503 : 201 });
  }) as unknown as typeof fetch;
  try {
    await cookerReminders(db, vapid);
    assert.deepEqual([...db.log.values()].map((x) => x.sent), [true, false, false]);
    for (let i = 0; i < 3; i++) await cookerReminders(db, vapid);
    assert.deepEqual([...db.log.values()].map((x) => x.sent), [true, true, false]);
    assert.deepEqual([tries[good.endpoint], tries[bad.endpoint], tries[dead.endpoint]], [1, 2, 2]);
    await assert.rejects(sendPush({ ...good, endpoint: "https://evil.example/x" }, {}, vapid));
    assert.equal(tries["https://evil.example/x"], undefined);
  } finally {
    globalThis.fetch = real;
  }
});
