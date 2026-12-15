import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { isOwner, ROLE_NAMES, useAuth } from "../../lib/auth";
import type { Role } from "../../lib/types";
import { supabase } from "../../lib/supabase";
import {
  addPerson, changeRole, linkMember, listPeople, removePerson, resetPassword,
  type ListMember, type MemberChoice, type Person,
} from "./api";

/*
 * People (owner only): everyone with a login, their role, which family-list name they rate as, and
 * "Add a person", "Reset password" and "Remove access". The database enforces the roles; the "people"
 * Edge Function does the login changes with the admin key and checks the caller is the owner.
 */

const ROLE_HELP: Record<Role, string> = {
  owner: "Everything, plus this People screen.",
  editor: "Add and edit recipes, rate anyone, use the Dungeon.",
  kid: "Browse, cook, spin the wheel, and rate only as themselves. No editing.",
  viewer: "Read the whole book, cook mode and photos. No rating or editing.",
};
const GIVABLE: Role[] = ["editor", "kid", "viewer"];

export function Component() {
  const { profile } = useAuth();
  if (!isOwner(profile)) return <Navigate to="/book" replace />;
  return <People />;
}

function People() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [members, setMembers] = useState<ListMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<{ name: string; email?: string; password: string; isNew: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await listPeople();
      setPeople(r.people);
      setMembers(r.members);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:py-8">
      <h2 className="font-display text-3xl font-semibold sm:text-4xl">People</h2>
      <p className="mt-1 text-ink-soft">Who can open the book, and what they can do. Only you see this page.</p>

      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">
          {error}{" "}
          <button type="button" className="btn-ghost ml-2 min-h-11 px-3 text-base" onClick={() => void load()}>Try again</button>
        </p>
      )}

      {!people && !error && <p className="mt-6 text-ink-soft" role="status">Loading…</p>}

      {people && (
        <>
          <ul className="mt-6 space-y-3">
            {people.map((p) => (
              <PersonCard key={p.id} person={p} members={members} onChanged={load} onError={setError}
                onPassword={(password) => setSecret({ name: p.name, password, isNew: false })} />
            ))}
          </ul>

          {adding ? (
            <AddPerson
              members={members}
              onCancel={() => setAdding(false)}
              onAdded={(r) => {
                setAdding(false);
                setSecret({ name: r.name, email: r.email, password: r.password, isNew: true });
                void load();
              }}
            />
          ) : (
            <button type="button" className="btn-primary mt-6 h-14 w-full text-xl sm:w-auto sm:px-8" onClick={() => setAdding(true)}>
              + Add a person
            </button>
          )}

          <FamilyList members={members} people={people} onChanged={load} />
        </>
      )}

      {secret && <PasswordOnce {...secret} onDone={() => setSecret(null)} />}
    </div>
  );
}

/** The names that rate, collect stamps and have tastes. Only the owner can delete one (the database checks too). */
function FamilyList({ members, people, onChanged }: { members: ListMember[]; people: Person[]; onChanged: () => Promise<void> }) {
  const [asking, setAsking] = useState<{ id: string; loses: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!members.length) return null;

  async function ask(m: ListMember) {
    setError(null);
    setAsking({ id: m.id, loses: null });
    const count = (table: string) => supabase.from(table).select("member_id", { count: "exact", head: true }).eq("member_id", m.id);
    const [stars, stamps] = await Promise.all([count("ratings"), count("passport_stamps")]);
    const many = (r: { error: unknown; count: number | null }) => (r.error || r.count === null ? "" : ` (${r.count})`);
    const loses = `all their ratings${many(stars)}, their tastes and allergies, and all their passport stamps${many(stamps)}`;
    setAsking((cur) => (cur?.id === m.id ? { id: m.id, loses } : cur));
  }

  async function remove(m: ListMember) {
    setBusy(true);
    setError(null);
    const { data, error } = await supabase.from("family_members").delete().eq("id", m.id).select("id");
    setBusy(false);
    if (error || !data?.length) return setError(`Couldn't delete ${m.name}: ${error?.message ?? "only the owner can do that"}.`);
    setAsking(null);
    await onChanged();
  }

  return (
    <section aria-labelledby="family-list" className="mt-10">
      <h3 id="family-list" className="font-display text-2xl font-semibold">Family list</h3>
      <p className="mt-1 text-ink-soft">The names that rate recipes, collect passport stamps and have tastes. Only you can delete one.</p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
      <ul className="mt-3 divide-y divide-rule rounded-2xl border border-rule bg-white/50">
        {members.map((m) => {
          const login = people.find((p) => p.memberId === m.id);
          const open = asking?.id === m.id;
          return (
            <li key={m.id} className="p-3">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1 text-lg font-semibold break-words">{m.name}{m.isKid && <span className="font-normal text-ink-soft"> (kid)</span>}</span>
                {!open && (
                  <button type="button" className="btn min-h-12 px-4 text-accent hover:bg-accent/10" disabled={busy} aria-label={`Delete ${m.name} from the family list`} onClick={() => void ask(m)}>
                    Delete name
                  </button>
                )}
              </div>
              {open && (
                <div role="alert" className="mt-2 rounded-xl bg-accent/10 p-3">
                  <p className="text-lg font-semibold text-accent">Delete {m.name} for good?</p>
                  <p className="mt-1">
                    {asking.loses ? `This also deletes ${asking.loses}. It can't be undone.` : "Checking what would go with it…"}
                  </p>
                  {login && <p className="mt-1">{login.you ? "Your" : "Their"} login keeps working, but can't rate until you pick another name for it above.</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className="btn min-h-12 bg-accent px-4 text-paper" disabled={busy || !asking.loses} onClick={() => void remove(m)}>
                      {busy ? "Deleting…" : `Yes, delete ${m.name}`}
                    </button>
                    <button type="button" className="btn-ghost min-h-12 px-6" disabled={busy} onClick={() => setAsking(null)}>Keep</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function lastSeen(p: Person): string {
  if (p.you) return "That's you";
  if (!p.lastSignIn) return "Hasn't signed in yet";
  const days = Math.floor((Date.now() - Date.parse(p.lastSignIn)) / 86_400_000);
  const when = days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
  return `Last signed in ${when}`;
}

/** Choices for "Rates as": unlinked names (plus their own), a new name, or none. */
function MemberOptions({ members, current }: { members: ListMember[]; current: string | null }) {
  return (
    <>
      <option value="">No stars (doesn't rate)</option>
      {members.filter((m) => !m.linked || m.id === current).map((m) => (
        <option key={m.id} value={m.id}>{m.name}{m.isKid ? " (kid)" : ""}</option>
      ))}
      <option value="new">New name on the family list</option>
    </>
  );
}

function PersonCard({ person: p, members, onChanged, onError, onPassword }: {
  person: Person; members: ListMember[]; onChanged: () => Promise<void>; onError: (m: string) => void; onPassword: (pw: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const roleId = useId();
  const memberId = useId();

  async function run(what: string, f: () => Promise<unknown>) {
    setBusy(what);
    try {
      await f();
      await onChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="rounded-2xl border border-rule bg-white/50 p-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="font-display text-2xl font-semibold">{p.name}</h3>
        <span className="min-w-0 truncate text-ink-soft">{p.email}</span>
      </div>
      <p className="mt-0.5 text-sm text-ink-soft">
        {lastSeen(p)}
        {p.mustChangePassword && !p.you && " · will choose a new password at the next sign-in"}
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={roleId} className="label">Role</label>
          {p.you ? (
            <p className="flex h-12 items-center text-lg font-semibold">{ROLE_NAMES[p.role]}</p>
          ) : (
            <select id={roleId} className="field h-12 text-lg" value={p.role} disabled={!!busy}
              onChange={(e) => void run("role", () => changeRole(p.id, e.target.value as Role))}>
              {GIVABLE.map((r) => <option key={r} value={r}>{ROLE_NAMES[r]}</option>)}
            </select>
          )}
          <p className="mt-1 text-sm text-ink-soft">{ROLE_HELP[p.role]}</p>
        </div>
        <div>
          <label htmlFor={memberId} className="label">Their stars (family ratings)</label>
          <select id={memberId} className="field h-12 text-lg" value={p.memberId ?? ""} disabled={!!busy}
            onChange={(e) => void run("link", () => linkMember(p.id, (e.target.value || null) as MemberChoice))}>
            <MemberOptions members={members} current={p.memberId} />
          </select>
          {p.role === "kid" && !p.memberId && (
            <p className="mt-1 text-sm font-semibold text-[#B42318]">Pick their name, or they can't rate anything.</p>
          )}
        </div>
      </div>

      {!p.you && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn-ghost min-h-12 px-4" disabled={!!busy}
            onClick={async () => {
              setBusy("reset");
              try {
                const r = await resetPassword(p.id);
                onPassword(r.password);
                await onChanged();
              } catch (e) {
                onError((e as Error).message);
              } finally {
                setBusy(null);
              }
            }}>
            {busy === "reset" ? "Resetting…" : "Reset password"}
          </button>
          {confirmRemove ? (
            <span className="flex flex-wrap items-center gap-2 rounded-xl bg-accent/10 p-2">
              <span className="px-1 font-semibold text-accent">Remove {p.name}'s access?</span>
              <button type="button" className="btn min-h-12 bg-accent px-4 text-paper" disabled={!!busy}
                onClick={() => void run("remove", () => removePerson(p.id))}>
                {busy === "remove" ? "Removing…" : "Yes, remove"}
              </button>
              <button type="button" className="btn-ghost min-h-12 px-4" disabled={!!busy} onClick={() => setConfirmRemove(false)}>Keep</button>
            </span>
          ) : (
            <button type="button" className="btn min-h-12 px-4 text-accent hover:bg-accent/10" disabled={!!busy} onClick={() => setConfirmRemove(true)}>
              Remove access
            </button>
          )}
        </div>
      )}
      {confirmRemove && (
        <p className="mt-2 text-sm text-ink-soft">
          Their login stops working. Recipes they added and their ratings stay in the book.
        </p>
      )}
    </li>
  );
}

function AddPerson({ members, onCancel, onAdded }: {
  members: ListMember[]; onCancel: () => void; onAdded: (r: { name: string; email: string; password: string }) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("kid");
  const [member, setMember] = useState<string>("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Until chosen: their own name if it's on the family list, else a new name for kids, none for others.
  const sameName = members.find((m) => !m.linked && m.name.toLowerCase() === name.trim().toLowerCase());
  const chosen: string = member !== "auto" ? member : sameName ? sameName.id : role === "kid" ? "new" : "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onAdded(await addPerson({ name: name.trim(), email: email.trim(), role, member: chosen || null }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6 rounded-2xl border-2 border-accent/40 bg-white/60 p-4 sm:p-5">
      <h3 className="font-display text-2xl font-semibold">Add a person</h3>
      <p className="mt-1 text-ink-soft">The app makes their login with a temporary password, which you tell them in person.</p>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="person-name" className="label">Name</label>
          <input id="person-name" required maxLength={40} className="field h-12 text-lg" value={name}
            onChange={(e) => setName(e.target.value)} placeholder="e.g. Maddy" autoComplete="off" />
        </div>
        <div>
          <label htmlFor="person-email" className="label">Email (their sign-in)</label>
          <input id="person-email" type="email" required className="field h-12 text-lg" value={email}
            onChange={(e) => setEmail(e.target.value)} autoComplete="off" inputMode="email" />
        </div>
      </div>

      <fieldset className="mt-4">
        <legend className="label">Role</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {GIVABLE.map((r) => (
            <label key={r} className={`flex min-h-14 cursor-pointer flex-col justify-center rounded-xl border-2 p-3 ${role === r ? "border-accent bg-accent/10" : "border-rule bg-paper"}`}>
              <span className="flex items-center gap-2 text-lg font-semibold">
                <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="size-5 accent-[var(--color-accent)]" />
                {ROLE_NAMES[r]}
              </span>
              <span className="mt-1 text-sm text-ink-soft">{ROLE_HELP[r]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-4">
        <label htmlFor="person-member" className="label">Their stars (family ratings)</label>
        <select id="person-member" className="field h-12 text-lg" value={chosen} onChange={(e) => setMember(e.target.value)}>
          <MemberOptions members={members} current={null} />
        </select>
        <p className="mt-1 text-sm text-ink-soft">
          Picking their name from the list keeps the ratings already given for them.
        </p>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}

      <div className="mt-5 flex flex-wrap gap-2">
        <button type="submit" className="btn-primary h-14 px-8 text-lg" disabled={busy}>
          {busy ? "Making their login…" : "Add person"}
        </button>
        <button type="button" className="btn-ghost h-14 px-6 text-lg" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Shows a temporary password once. */
function PasswordOnce({ name, email, password, isNew, onDone }: {
  name: string; email?: string; password: string; isNew: boolean; onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="pw-title">
      <div className="w-full max-w-md rounded-2xl bg-paper p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl">
        <h2 id="pw-title" className="font-display text-3xl font-semibold">
          {isNew ? `${name} can sign in now` : `New password for ${name}`}
        </h2>
        <p className="mt-2 text-lg text-ink-soft">Tell them in person. This is the only time it's shown.</p>
        {email && (
          <>
            <p className="mt-4 text-sm font-semibold text-ink-soft">Email</p>
            <p className="text-lg break-all">{email}</p>
          </>
        )}
        <p className="mt-4 text-sm font-semibold text-ink-soft">Temporary password</p>
        <p className="mt-1 rounded-xl border-2 border-accent bg-white p-3 text-center font-mono text-2xl font-semibold tracking-wide break-all select-all">
          {password}
        </p>
        <p className="mt-2 text-base text-ink-soft">They'll choose their own password the first time they sign in.</p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <button type="button" className="btn-ghost h-14 flex-1 text-lg"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(password);
                setCopied(true);
              } catch {
                /* the password is on screen to read */
              }
            }}>
            {copied ? "Copied ✓" : "Copy password"}
          </button>
          <button type="button" autoFocus className="btn-primary h-14 flex-1 text-lg" onClick={onDone}>Done</button>
        </div>
      </div>
    </div>
  );
}
