import { supabase } from "../../lib/supabase";
import type { Role } from "../../lib/types";

/** Talks to the "people" Edge Function, which holds the admin key and checks you're the owner. */

export interface Person {
  id: string;
  name: string;
  role: Role;
  email: string | null;
  lastSignIn: string | null;
  mustChangePassword: boolean;
  memberId: string | null;
  memberName: string | null;
  you: boolean;
}

export interface ListMember {
  id: string;
  name: string;
  isKid: boolean;
  linked: boolean;
}

/** "<family_members id>", "new" (add their name to the family list) or null (no stars). */
export type MemberChoice = string | null;

async function call<T>(body: object): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>("people", { body });
  if (!error && data) return data;
  let message = error?.message ?? "No answer came back.";
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      message = (await ctx.json()).error ?? message;
    } catch {
      /* not JSON */
    }
  } else if (/fetch|network|load failed/i.test(message)) {
    message = "Couldn't reach Supabase. Check the connection and try again.";
  }
  throw new Error(message);
}

export const listPeople = () => call<{ people: Person[]; members: ListMember[] }>({ action: "list" });
export const addPerson = (p: { name: string; email: string; role: Role; member: MemberChoice }) =>
  call<{ userId: string; name: string; email: string; password: string }>({ action: "add", ...p });
export const changeRole = (userId: string, role: Role) => call<{ ok: true }>({ action: "role", userId, role });
export const linkMember = (userId: string, member: MemberChoice) => call<{ ok: true }>({ action: "link", userId, member });
export const resetPassword = (userId: string) => call<{ name: string; password: string }>({ action: "reset", userId });
export const removePerson = (userId: string) => call<{ ok: true }>({ action: "remove", userId });
