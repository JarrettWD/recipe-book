import { useCallback, useId, useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { Profile } from "../../lib/types";
import { useLive } from "./api";
import { buildList, SECTION_NAMES, SECTIONS, sectionFor, type PlannedForList, type ShoppingItem } from "./shopping";
import { addDays, fromIso, weekFrom, weekLabel, weekName, weekSub } from "./week";

/*
 * The week's shopping list, grouped by store section, live on everyone's phone.
 * - Everyone except Viewers ticks things off and adds their own items ("paper towels").
 * - Owner/Editor also remake it from the plan, mark "I already have this", and remove anything.
 * - A kid can remove only items they typed in themselves. (The database enforces all of this.)
 * Ticked items drop to "In the cart" at the bottom; "Already have" items are tucked away below that.
 */

export function Component() {
  const { profile } = useAuth();
  if (!profile || profile.role === "viewer") return <Navigate to="/book" replace />;
  return <ShoppingList me={profile} />;
}

function ShoppingList({ me }: { me: Profile }) {
  const editor = canEdit(me);
  const [params, setParams] = useSearchParams();
  const week = weekFrom(params.get("week"));
  const [items, setItems] = useState<ShoppingItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [own, setOwn] = useState("");
  const [busy, setBusy] = useState(false);
  const ownId = useId();

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("shopping_items").select("*").eq("week_start", week).order("name");
    if (error) return setError(error.message);
    setError(null);
    setItems((data ?? []) as ShoppingItem[]);
  }, [week]);
  useLive(["shopping_items"], `list-${week}`, load);

  const say = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 5000);
  };

  async function change(item: ShoppingItem, patch: Partial<Pick<ShoppingItem, "checked" | "have">>) {
    setItems((list) => list?.map((x) => (x.id === item.id ? { ...x, ...patch } : x)) ?? list);
    const { error } = await supabase.from("shopping_items").update(patch).eq("id", item.id);
    if (error) {
      setItems((list) => list?.map((x) => (x.id === item.id ? item : x)) ?? list);
      say(`Couldn't save that: ${error.message}`);
    }
  }

  async function remove(item: ShoppingItem) {
    setItems((list) => list?.filter((x) => x.id !== item.id) ?? list);
    const { error } = await supabase.from("shopping_items").delete().eq("id", item.id);
    if (error) {
      say(`Couldn't remove that: ${error.message}`);
      await load();
    }
  }

  async function addOwn(e: FormEvent) {
    e.preventDefault();
    const name = own.trim().replace(/\s+/g, " ").slice(0, 80);
    if (!name) return;
    setBusy(true);
    const { error } = await supabase.from("shopping_items").insert({
      household_id: me.household_id,
      week_start: week,
      name: name.charAt(0).toUpperCase() + name.slice(1),
      section: sectionFor(name),
      source: "own",
    });
    setBusy(false);
    if (error) return say(`Couldn't add that: ${error.message}`);
    setOwn("");
    await load();
  }

  async function remake() {
    setBusy(true);
    const { data, error } = await supabase
      .from("meal_plan")
      .select("servings, recipe:recipes(title, servings, ingredients)")
      .gte("day", week)
      .lte("day", addDays(week, 6));
    const res = error ? { error: error.message, count: 0 } : await buildList(week, (data ?? []) as unknown as PlannedForList[]);
    setBusy(false);
    if (res.error) return say(`Couldn't make the list: ${res.error}`);
    say(res.count ? `Made from the plan: ${res.count} item${res.count === 1 ? "" : "s"}.` : "No recipes planned this week, so nothing came from the plan.");
    await load();
  }

  const toBuy = (items ?? []).filter((i) => !i.checked && !i.have);
  const inCart = (items ?? []).filter((i) => i.checked && !i.have);
  const have = (items ?? []).filter((i) => i.have);
  const mayRemove = (i: ShoppingItem) => editor || (i.source === "own" && i.added_by === me.id);
  const goWeek = (n: number) => setParams({ week: addDays(week, 7 * n) }, { replace: true });

  return (
    <>
    <div className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-6 sm:py-6 print:hidden">
      <Link to={`/plan?week=${week}`} className="tap inline-flex items-center gap-1 rounded-lg px-2 font-semibold text-accent hover:bg-paper-deep">
        ‹ Back to the plan
      </Link>
      <div className="mt-1 flex items-center gap-2">
        <button type="button" onClick={() => goWeek(-1)} aria-label="Previous week" className="tap grid size-12 shrink-0 place-items-center rounded-full border border-rule bg-paper text-2xl hover:bg-paper-deep">‹</button>
        <div className="min-w-0 flex-1 text-center">
          <h2 className="font-display text-3xl font-semibold sm:text-4xl">Shopping list</h2>
          <p className="text-ink-soft">{weekName(week)} · {weekSub(week)}</p>
        </div>
        <button type="button" onClick={() => goWeek(1)} aria-label="Next week" className="tap grid size-12 shrink-0 place-items-center rounded-full border border-rule bg-paper text-2xl hover:bg-paper-deep">›</button>
      </div>

      <form onSubmit={addOwn} className="mt-4 flex gap-2">
        <label htmlFor={ownId} className="sr-only">Add an item</label>
        <input id={ownId} className="field h-14 text-lg" maxLength={80} placeholder="Add an item, e.g. paper towels" value={own} onChange={(e) => setOwn(e.target.value)} autoComplete="off" />
        <button type="submit" className="btn-primary h-14 shrink-0 px-6 text-lg" disabled={busy || !own.trim()}>Add</button>
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-ghost h-12" disabled={!items?.length} onClick={() => window.print()}>🖨️ Print</button>
        {editor && <button type="button" className="btn-ghost h-12" disabled={busy} onClick={() => void remake()}>↻ Update from the plan</button>}
      </div>
      {editor && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-sm text-ink-soft">“Update from the plan” keeps ticks and “already have”. Tap <strong>Have it</strong> for things already in the cupboard.</p>
        </div>
      )}

      {error && <p role="alert" className="mt-4 rounded-lg bg-accent/10 p-3 text-accent">Couldn't load the list: {error}</p>}
      {!items && !error && <p className="mt-6 text-center text-ink-soft" role="status">Loading the list…</p>}

      {items && items.length === 0 && (
        <div className="mt-8 text-center">
          <p className="text-lg text-ink-soft">Nothing on this week's list yet.</p>
          {editor && <button type="button" className="btn-primary mt-3 h-14 text-lg" disabled={busy} onClick={() => void remake()}>🛒 Make it from the plan</button>}
        </div>
      )}

      {items && items.length > 0 && (
        <p className="mt-4 text-center font-semibold text-ink-soft" aria-live="polite">
          {toBuy.length === 0 ? "All done! 🎉" : `${inCart.length} of ${toBuy.length + inCart.length} in the cart`}
        </p>
      )}

      {SECTIONS.map((s) => {
        const list = toBuy.filter((i) => i.section === s);
        if (!list.length) return null;
        return (
          <section key={s} className="mt-5">
            <h3 className="font-display text-xl font-semibold">{SECTION_NAMES[s]}</h3>
            <ul className="mt-2 space-y-2">
              {list.map((i) => (
                <Row key={i.id} item={i} onTick={() => void change(i, { checked: true })}
                  onHave={editor ? () => void change(i, { have: true }) : undefined}
                  onRemove={mayRemove(i) ? () => void remove(i) : undefined} />
              ))}
            </ul>
          </section>
        );
      })}

      {inCart.length > 0 && (
        <section className="mt-8">
          <h3 className="font-display text-xl font-semibold text-ink-soft">In the cart ({inCart.length})</h3>
          <ul className="mt-2 space-y-2">
            {inCart.map((i) => (
              <Row key={i.id} item={i} onTick={() => void change(i, { checked: false })} onRemove={mayRemove(i) ? () => void remove(i) : undefined} />
            ))}
          </ul>
        </section>
      )}

      {have.length > 0 && (
        <details className="mt-8 rounded-xl border border-rule bg-white/40 p-3">
          <summary className="tap flex cursor-pointer items-center font-display text-xl font-semibold text-ink-soft">Already have ({have.length})</summary>
          <ul className="mt-2 divide-y divide-rule/70">
            {have.map((i) => (
              <li key={i.id} className="flex items-center gap-2 py-1">
                <span className="min-w-0 flex-1 text-lg">{i.name}{i.amount && <span className="text-ink-soft"> · {i.amount}</span>}</span>
                {editor && <button type="button" className="btn-ghost h-12" onClick={() => void change(i, { have: false })}>Put back</button>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {toast && (
        <div role="status" className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-md rounded-xl bg-ink px-4 py-3 text-paper shadow-lg">
          {toast}
        </div>
      )}
    </div>
    {items && <PrintedList week={week} items={toBuy} skipped={inCart.length + have.length} />}
    </>
  );
}

/** Printed: black and white, grouped by store section, empty boxes to tick with a pen, two columns
 *  so most weeks fit on one page. Leaves out what's already in the cart or at home. */
function PrintedList({ week, items, skipped }: { week: string; items: ShoppingItem[]; skipped: number }) {
  return (
    <div className="hidden text-[10pt] leading-tight text-black print:block">
      <h1 className="text-[16pt] font-bold">Shopping list · {weekLabel(week)} {fromIso(addDays(week, 6)).getFullYear()}</h1>
      {skipped > 0 && <p className="text-[9pt]">Not printed: {skipped} item{skipped === 1 ? "" : "s"} already in the cart or at home.</p>}
      <div className="mt-2 columns-2 gap-6">
        {SECTIONS.map((s) => {
          const list = items.filter((i) => i.section === s);
          if (!list.length) return null;
          return (
            <section key={s} className="mb-2">
              <h2 className="mb-0.5 break-after-avoid border-b border-black text-[11pt] font-bold tracking-wide uppercase">{SECTION_NAMES[s]}</h2>
              <ul>
                {list.map((i) => (
                  <li key={i.id} className="flex break-inside-avoid items-start gap-1.5 py-px">
                    <span aria-hidden className="mt-px inline-block size-[10pt] shrink-0 border-[1.5px] border-black" />
                    <span>
                      <strong>{i.name}</strong>
                      {i.amount && <> · {i.amount}</>}
                      {i.for_recipes.length > 0 && <span className="text-[8pt] italic"> ({i.for_recipes.join(", ")})</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Row({ item, onTick, onHave, onRemove }: {
  item: ShoppingItem;
  onTick: () => void;
  onHave?: () => void;
  onRemove?: () => void;
}) {
  const done = item.checked;
  return (
    <li className={`flex items-stretch overflow-hidden rounded-xl border ${done ? "border-rule/60 bg-paper-deep/50" : "border-rule bg-white/75"}`}>
      <button type="button" role="checkbox" aria-checked={done} onClick={onTick}
        className="tap flex min-h-16 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left hover:bg-paper-deep/60">
        <span aria-hidden className={`grid size-9 shrink-0 place-items-center rounded-lg border-2 text-xl font-bold ${done ? "border-[#2F7D4F] bg-[#2F7D4F] text-white" : "border-ink-soft/60 bg-white"}`}>
          {done ? "✓" : ""}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`text-lg font-semibold ${done ? "text-ink-soft line-through" : ""}`}>{item.name}</span>
          {item.amount && <span className="text-lg text-ink-soft"> · {item.amount}</span>}
          {item.for_recipes.length > 0 && <span className="block truncate text-sm text-ink-soft">for {item.for_recipes.join(", ")}</span>}
        </span>
      </button>
      {onHave && (
        <button type="button" onClick={onHave} title="I already have this" aria-label={`I already have ${item.name}`}
          className="tap shrink-0 border-l border-rule px-3 text-sm font-semibold text-ink-soft hover:bg-paper-deep">
          Have it
        </button>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${item.name}`} title="Remove"
          className="tap w-12 shrink-0 border-l border-rule text-2xl text-ink-soft hover:bg-paper-deep">
          ×
        </button>
      )}
    </li>
  );
}
