import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Navigate, useSearchParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { FamilyMember, Profile } from "../../lib/types";
import { COMMON_ITEMS, hasTastes, type TasteList, type TasteProfile } from "./match";

/*
 * Taste profiles: loves, dislikes, "won't eat", allergies and a short note for everyone on the family
 * list. Owners/editors edit anyone's; a kid edits only their own and can't change allergies; viewers
 * don't see this page. The database enforces the same rules.
 * /tastes?mine=1 (from the "Tell Chef Moose what you like!" card) opens the signed-in person's own profile.
 */

const LISTS: { key: TasteList; label: string; short: string; chip: string; on: string }[] = [
  { key: "loves", label: "Loves", short: "Loves", chip: "border-[#2F7D4F]/40 bg-[#E3F2E7] text-[#1E5C38]", on: "border-[#2F7D4F] bg-[#2F7D4F] text-white" },
  { key: "dislikes", label: "Doesn't like", short: "Dislikes", chip: "border-[#B7791F]/40 bg-[#FDF3DC] text-[#7A4E08]", on: "border-[#B7791F] bg-[#B7791F] text-white" },
  { key: "wont_eat", label: "Won't eat", short: "Won't eat", chip: "border-[#C2410C]/40 bg-[#FFF1E6] text-[#9A3412]", on: "border-[#C2410C] bg-[#C2410C] text-white" },
  { key: "allergies", label: "Allergies", short: "Allergies", chip: "border-[#B42318]/50 bg-[#FEE4E2] text-[#7A1A12]", on: "border-[#B42318] bg-[#B42318] text-white" },
];
/** An item can only be in one of these at a time (allergies are separate). */
const LIKING: TasteList[] = ["loves", "dislikes", "wont_eat"];
const MAX_NOTE = 200;

const empty = (member_id: string): TasteProfile => ({ member_id, loves: [], dislikes: [], wont_eat: [], allergies: [], note: null });
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const tidy = (s: string) => {
  const t = s.trim().replace(/\s+/g, " ").slice(0, 40);
  return t.charAt(0).toUpperCase() + t.slice(1);
};

type Member = FamilyMember & { profile_id: string | null };

export function Component() {
  const { profile } = useAuth();
  if (!profile || profile.role === "viewer") return <Navigate to="/book" replace />;
  return <Tastes me={profile} />;
}

function Tastes({ me }: { me: Profile }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [tastes, setTastes] = useState<Record<string, TasteProfile>>({});
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);
  const editor = canEdit(me);
  const [params, setParams] = useSearchParams();
  const openMine = params.has("mine");

  useEffect(() => {
    (async () => {
      const [m, t] = await Promise.all([
        supabase.from("family_members").select("id, display_name, is_kid, sort_order, profile_id").order("sort_order"),
        supabase.from("taste_profiles").select("member_id, loves, dislikes, wont_eat, allergies, note"),
      ]);
      if (m.error || t.error) return setError((m.error ?? t.error)!.message);
      setMembers((m.data ?? []) as Member[]);
      setTastes(Object.fromEntries(((t.data ?? []) as TasteProfile[]).map((p) => [p.member_id, p])));
    })();
  }, []);

  const mayEdit = (m: Member) => editor || (me.role === "kid" && m.profile_id === me.id);

  useEffect(() => {
    if (!openMine || !members) return;
    const mine = members.find((m) => m.profile_id === me.id);
    if (mine) setEditing(mine);
    setParams({}, { replace: true });
  }, [openMine, members, me.id, setParams]);

  // A kid's own card comes first: it's the one they can change.
  const shown = members && me.role === "kid"
    ? [...members].sort((a, b) => Number(b.profile_id === me.id) - Number(a.profile_id === me.id))
    : members;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:py-8">
      <h2 className="font-display text-3xl font-semibold sm:text-4xl">Taste profiles</h2>
      <p className="mt-1 text-ink-soft">
        What everyone loves, doesn't like, won't eat or is allergic to. Recipe pages use it for "Who'll like this?" and allergy
        warnings, and Chef Moose uses it to suggest swaps.
      </p>
      {error && <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">Couldn't load the profiles: {error}</p>}
      {!members && !error && <p className="mt-6 text-ink-soft" role="status">Loading…</p>}

      <ul className="mt-6 space-y-3">
        {shown?.map((m) => {
          const p = tastes[m.id];
          const filled = hasTastes(p);
          return (
            <li key={m.id} className="rounded-2xl border border-rule bg-white/50 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="min-w-0 font-display text-2xl font-semibold break-words">{m.display_name}</h3>
                {m.profile_id === me.id && <span className="rounded-full bg-accent/10 px-2.5 py-0.5 text-sm font-semibold text-accent">You</span>}
                {mayEdit(m) && (
                  <button type="button" className="btn-primary ml-auto h-14 rounded-full px-6 text-lg" onClick={() => setEditing(m)}
                    aria-label={`${filled ? "Edit" : "Fill in"} ${m.display_name}'s tastes`}>
                    <span aria-hidden>{filled ? "✏️" : "😋"}</span> {filled ? "Edit" : "Fill in"}
                  </button>
                )}
              </div>
              {filled ? (
                <div className="mt-2 space-y-2">
                  {LISTS.map((l) =>
                    p[l.key].length ? (
                      <div key={l.key} className="flex flex-wrap items-center gap-1.5">
                        <span className="w-24 shrink-0 text-sm font-semibold text-ink-soft">{l.short}</span>
                        {p[l.key].map((x) => (
                          <span key={x} className={`rounded-full border px-2.5 py-0.5 text-sm font-semibold ${l.chip}`}>{x}</span>
                        ))}
                      </div>
                    ) : null,
                  )}
                  {p.note && <p className="text-ink-soft italic">“{p.note}”</p>}
                </div>
              ) : (
                <p className="mt-1 text-ink-soft">No taste profile yet.</p>
              )}
            </li>
          );
        })}
      </ul>

      {editing && (
        <TasteEditor
          member={editing}
          initial={tastes[editing.id] ?? empty(editing.id)}
          exists={!!tastes[editing.id]}
          allergiesLocked={!editor}
          onClose={() => setEditing(null)}
          onSaved={(p) => setTastes((t) => ({ ...t, [p.member_id]: p }))}
        />
      )}
    </div>
  );
}

function TasteEditor({
  member,
  initial,
  exists,
  allergiesLocked,
  onClose,
  onSaved,
}: {
  member: Member;
  initial: TasteProfile;
  /** Saved before (update it) or new (add it) */
  exists: boolean;
  allergiesLocked: boolean;
  onClose: () => void;
  onSaved: (p: TasteProfile) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<TasteProfile>(initial);
  const [tab, setTab] = useState<TasteList>("loves");
  const [own, setOwn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const ownId = useId();
  const noteId = useId();

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const locked = tab === "allergies" && allergiesLocked;
  const list = LISTS.find((l) => l.key === tab)!;
  const has = (key: TasteList, item: string) => draft[key].some((x) => same(x, item));

  function toggle(item: string) {
    if (locked) return;
    setDraft((d) => {
      const next = { ...d };
      if (has(tab, item)) {
        next[tab] = d[tab].filter((x) => !same(x, item));
      } else {
        // Loving and not liking the same thing can't both be true.
        if (LIKING.includes(tab)) for (const k of LIKING) next[k] = d[k].filter((x) => !same(x, item));
        next[tab] = [...next[tab], item];
      }
      return next;
    });
  }

  function addOwn(e: FormEvent) {
    e.preventDefault();
    const item = tidy(own);
    if (!item) return;
    if (!has(tab, item)) toggle(COMMON_ITEMS.find((c) => same(c, item)) ?? item);
    setOwn("");
  }

  async function save() {
    setBusy(true);
    setError(null);
    const row = {
      member_id: member.id,
      loves: draft.loves,
      dislikes: draft.dislikes,
      wont_eat: draft.wont_eat,
      allergies: draft.allergies,
      note: draft.note?.trim() ? draft.note.trim().slice(0, MAX_NOTE) : null,
    };
    // Update an existing profile, add a new one. (Not one "upsert": the database checks a kid's
    // save as a brand-new profile first, and would see their existing allergies as an addition.)
    const cols = "member_id, loves, dislikes, wont_eat, allergies, note";
    const { data, error } = exists
      ? await supabase.from("taste_profiles").update(row).eq("member_id", member.id).select(cols).single()
      : await supabase.from("taste_profiles").insert(row).select(cols).single();
    setBusy(false);
    if (error) return setError(`Couldn't save: ${error.message}`);
    onSaved(data as TasteProfile);
    ref.current?.close();
  }

  // The quick chips, plus anything typed for this list that isn't one of them.
  const extras = draft[tab].filter((x) => !COMMON_ITEMS.some((c) => same(c, x)));

  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-0 mt-auto flex h-[92dvh] max-h-none w-full max-w-none flex-col overflow-hidden rounded-t-3xl bg-paper p-0 text-ink shadow-2xl backdrop:bg-ink/45 sm:m-auto sm:h-[min(90dvh,54rem)] sm:w-[min(44rem,calc(100vw-2rem))] sm:rounded-3xl"
    >
      <div className="flex shrink-0 items-center gap-3 border-b border-rule px-4 py-2">
        <h2 id={titleId} className="min-w-0 flex-1 truncate font-display text-2xl font-semibold">{member.display_name}'s tastes</h2>
        <button type="button" onClick={() => ref.current?.close()} aria-label="Close without saving" className="tap grid size-12 shrink-0 place-items-center rounded-full text-3xl text-ink-soft hover:bg-paper-deep">
          ×
        </button>
      </div>

      {/* Which list */}
      <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-rule px-3 py-3 sm:grid-cols-4" role="tablist" aria-label="Which list">
        {LISTS.map((l) => (
          <button
            key={l.key}
            type="button"
            role="tab"
            aria-selected={tab === l.key}
            onClick={() => setTab(l.key)}
            className={`tap rounded-xl border-2 px-2 text-base font-semibold ${tab === l.key ? l.on : l.chip}`}
          >
            {l.label}
            {draft[l.key].length > 0 && <span className="ml-1 opacity-80">({draft[l.key].length})</span>}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" role="tabpanel" aria-label={list.label}>
        {locked ? (
          <p className="rounded-xl bg-[#FEE4E2] p-3 text-[#7A1A12]">Only a grown-up can change allergies. Ask one to help!</p>
        ) : (
          <p className="text-ink-soft">Tap to add to <strong>{list.label.toLowerCase()}</strong>, tap again to take it off.</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {[...COMMON_ITEMS, ...extras].map((item) => {
            const on = has(tab, item);
            return (
              <button
                key={item}
                type="button"
                aria-pressed={on}
                disabled={locked}
                onClick={() => toggle(item)}
                className={`tap rounded-full border-2 px-4 text-base font-semibold disabled:opacity-60 ${on ? list.on : "border-rule bg-white/70 text-ink hover:bg-paper-deep"}`}
              >
                {on && <span aria-hidden>✓ </span>}
                {item}
              </button>
            );
          })}
        </div>

        {!locked && (
          <form onSubmit={addOwn} className="mt-4 flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <label htmlFor={ownId} className="label">Add your own</label>
              <input id={ownId} className="field h-12 text-lg" maxLength={40} value={own} onChange={(e) => setOwn(e.target.value)} placeholder="e.g. Zucchini" autoComplete="off" />
            </div>
            <button type="submit" className="btn-ghost h-12 shrink-0 px-5 text-lg" disabled={!own.trim()}>Add</button>
          </form>
        )}

        <label htmlFor={noteId} className="label mt-6">Note (optional)</label>
        <textarea
          id={noteId}
          rows={2}
          maxLength={MAX_NOTE}
          className="field resize-none text-lg"
          placeholder="e.g. Likes sauce on the side"
          value={draft.note ?? ""}
          onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
        />
        <p className="mt-1 text-right text-xs text-ink-soft">{(draft.note ?? "").length}/{MAX_NOTE}</p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-rule px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {error && <p role="alert" className="w-full rounded-lg bg-accent/10 p-2 text-accent">{error}</p>}
        <button type="button" className="btn-primary h-14 flex-1 text-lg" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn-ghost h-14 px-6 text-lg" disabled={busy} onClick={() => ref.current?.close()}>Cancel</button>
      </div>
    </dialog>,
    document.body,
  );
}
