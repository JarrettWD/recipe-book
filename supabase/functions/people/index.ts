/*
 * people: the owner's People screen. Lists the household's logins, adds a person (creates their login
 * with a temporary password), changes a role, links a login to a family-list name, resets a password
 * and removes access.
 *
 * Creating and changing logins needs Supabase's admin (service role) key. It stays here, on Supabase's
 * servers; the app never sees it. Every call must come from the signed-in OWNER of a household, and
 * only touches people in that household.
 *
 * POST { action: "list" }
 *      { action: "add", name, email, role, member: "<family_members id>" | "new" | null }
 *      { action: "role", userId, role }
 *      { action: "link", userId, member: "<family_members id>" | null }
 *      { action: "reset", userId }
 *      { action: "remove", userId }
 */
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.119.2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Role = "owner" | "editor" | "kid" | "viewer";
/** Roles the owner can give. There's one owner: you. */
const GIVABLE: Role[] = ["editor", "kid", "viewer"];

// Temporary passwords are easy to read out loud: "Basil-Mango-Waffle-47". They only work until the first
// sign-in, when the person must choose their own.
const WORDS = [
  "Apple", "Bagel", "Basil", "Berry", "Biscuit", "Butter", "Carrot", "Cherry", "Cocoa", "Cookie", "Crumble",
  "Cupcake", "Ginger", "Gravy", "Honey", "Lemon", "Mango", "Maple", "Melon", "Muffin", "Noodle", "Nutmeg",
  "Olive", "Orange", "Pancake", "Pastry", "Peach", "Peanut", "Pepper", "Pickle", "Pretzel", "Pudding",
  "Pumpkin", "Radish", "Raisin", "Salsa", "Scone", "Sesame", "Sprout", "Sugar", "Taco", "Toast", "Tomato",
  "Truffle", "Turnip", "Vanilla", "Waffle", "Walnut", "Yogurt", "Zucchini", "Brownie", "Crouton", "Dumpling",
  "Fudge", "Granola", "Hazelnut", "Kiwi", "Lentil", "Meringue", "Oatmeal", "Parsnip", "Quiche", "Risotto", "Saffron",
];
function tempPassword(): string {
  const n = crypto.getRandomValues(new Uint32Array(4));
  const w = (i: number) => WORDS[n[i] % WORDS.length];
  return `${w(0)}-${w(1)}-${w(2)}-${10 + (n[3] % 90)}`;
}

const cleanEmail = (s: unknown) => (typeof s === "string" ? s.trim().toLowerCase() : "");
const cleanName = (s: unknown) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

    // 1. Who is calling? Must be a signed-in owner.
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) throw new HttpError(401, "Please sign in first.");
    const { data: who, error: whoErr } = await admin.auth.getUser(authHeader.slice(7));
    if (whoErr || !who.user) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
    const me = who.user.id;
    const { data: myProfile } = await admin.from("profiles").select("household_id, role").eq("id", me).maybeSingle();
    if (!myProfile || myProfile.role !== "owner") throw new HttpError(403, "Only the book's owner can manage people.");
    const household: string = myProfile.household_id;

    const body = await req.json().catch(() => ({}));
    switch (body.action) {
      case "list":
        return json(await list(admin, household, me));
      case "add":
        return json(await add(admin, household, body));
      case "role":
        return json(await setRole(admin, household, me, body));
      case "link":
        return json(await link(admin, household, body));
      case "reset":
        return json(await reset(admin, household, me, body));
      case "remove":
        return json(await remove(admin, household, me, body));
      default:
        throw new HttpError(400, "Unknown action.");
    }
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: `Something went wrong: ${(e as Error).message}` }, 500);
  }
});

/** A person in this household (not the caller unless allowed). */
async function personIn(admin: SupabaseClient, household: string, userId: unknown) {
  if (typeof userId !== "string") throw new HttpError(400, "Who?");
  const { data } = await admin.from("profiles").select("id, display_name, role").eq("id", userId).eq("household_id", household).maybeSingle();
  if (!data) throw new HttpError(404, "That person isn't in your household.");
  return data as { id: string; display_name: string; role: Role };
}

async function list(admin: SupabaseClient, household: string, me: string) {
  const [{ data: profiles, error }, { data: members }] = await Promise.all([
    admin.from("profiles").select("id, display_name, role, must_change_password, created_at").eq("household_id", household).order("created_at"),
    admin.from("family_members").select("id, display_name, is_kid, profile_id, sort_order").eq("household_id", household).order("sort_order"),
  ]);
  if (error) throw new HttpError(500, error.message);
  const people = await Promise.all(
    (profiles ?? []).map(async (p) => {
      const { data } = await admin.auth.admin.getUserById(p.id);
      const member = (members ?? []).find((m) => m.profile_id === p.id);
      return {
        id: p.id,
        name: p.display_name,
        role: p.role,
        email: data.user?.email ?? null,
        lastSignIn: data.user?.last_sign_in_at ?? null,
        mustChangePassword: p.must_change_password,
        memberId: member?.id ?? null,
        memberName: member?.display_name ?? null,
        you: p.id === me,
      };
    }),
  );
  return {
    people,
    members: (members ?? []).map((m) => ({ id: m.id, name: m.display_name, isKid: m.is_kid, linked: !!m.profile_id })),
  };
}

/** Links a login to a family-list name ("new" makes one), or unlinks it (null). */
async function linkMember(admin: SupabaseClient, household: string, userId: string, member: unknown, name: string, role: Role) {
  await admin.from("family_members").update({ profile_id: null }).eq("household_id", household).eq("profile_id", userId);
  if (member == null || member === "") return;
  if (member === "new") {
    const { data: last } = await admin.from("family_members").select("sort_order").eq("household_id", household)
      .order("sort_order", { ascending: false }).limit(1).maybeSingle();
    const { error } = await admin.from("family_members").insert({
      household_id: household, display_name: name.slice(0, 40), is_kid: role === "kid", profile_id: userId,
      sort_order: (last?.sort_order ?? 0) + 1,
    });
    if (error) {
      throw new HttpError(409, error.code === "23505" ? `"${name}" is already on the family list. Pick that name instead of "new".` : error.message);
    }
    return;
  }
  if (typeof member !== "string") throw new HttpError(400, "Which family-list name?");
  const { data: m } = await admin.from("family_members").select("id, profile_id").eq("id", member).eq("household_id", household).maybeSingle();
  if (!m) throw new HttpError(404, "That family-list name isn't in your household.");
  if (m.profile_id && m.profile_id !== userId) throw new HttpError(409, "That name already belongs to another login.");
  const { error } = await admin.from("family_members").update({ profile_id: userId }).eq("id", member);
  if (error) throw new HttpError(500, error.message);
}

async function add(admin: SupabaseClient, household: string, body: Record<string, unknown>) {
  const name = cleanName(body.name);
  const email = cleanEmail(body.email);
  const role = body.role as Role;
  if (!name || name.length > 40) throw new HttpError(400, "Enter their name (up to 40 letters).");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "That email address doesn't look right.");
  if (!GIVABLE.includes(role)) throw new HttpError(400, "Pick Editor, Kid or Viewer.");

  const password = tempPassword();
  const { data: created, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { display_name: name },
  });
  if (error || !created.user) {
    const taken = /already|registered|exists/i.test(error?.message ?? "");
    throw new HttpError(taken ? 409 : 500, taken ? "There's already a login with that email." : `Couldn't create the login: ${error?.message}`);
  }
  const userId = created.user.id;
  try {
    const { error: pErr } = await admin.from("profiles").insert({
      id: userId, household_id: household, display_name: name, role, must_change_password: true,
    });
    if (pErr) throw new HttpError(500, `Couldn't save their profile: ${pErr.message}`);
    await linkMember(admin, household, userId, body.member, name, role);
  } catch (e) {
    // Undo, so a half-made login isn't left behind.
    await admin.auth.admin.deleteUser(userId);
    throw e;
  }
  return { userId, name, email, password };
}

async function setRole(admin: SupabaseClient, household: string, me: string, body: Record<string, unknown>) {
  const p = await personIn(admin, household, body.userId);
  if (p.id === me) throw new HttpError(400, "You stay the owner.");
  const role = body.role as Role;
  if (!GIVABLE.includes(role)) throw new HttpError(400, "Pick Editor, Kid or Viewer.");
  const { error } = await admin.from("profiles").update({ role }).eq("id", p.id);
  if (error) throw new HttpError(500, error.message);
  return { ok: true };
}

async function link(admin: SupabaseClient, household: string, body: Record<string, unknown>) {
  const p = await personIn(admin, household, body.userId);
  await linkMember(admin, household, p.id, body.member, p.display_name, p.role);
  return { ok: true };
}

async function reset(admin: SupabaseClient, household: string, me: string, body: Record<string, unknown>) {
  const p = await personIn(admin, household, body.userId);
  if (p.id === me) throw new HttpError(400, "Change your own password from the sign-in screen instead.");
  const password = tempPassword();
  const { error } = await admin.auth.admin.updateUserById(p.id, { password });
  if (error) throw new HttpError(500, `Couldn't reset the password: ${error.message}`);
  await admin.from("profiles").update({ must_change_password: true }).eq("id", p.id);
  return { name: p.display_name, password };
}

async function remove(admin: SupabaseClient, household: string, me: string, body: Record<string, unknown>) {
  const p = await personIn(admin, household, body.userId);
  if (p.id === me) throw new HttpError(400, "You can't remove yourself.");
  const { error } = await admin.auth.admin.deleteUser(p.id);
  if (error) throw new HttpError(500, `Couldn't remove their access: ${error.message}`);
  return { ok: true };
}
