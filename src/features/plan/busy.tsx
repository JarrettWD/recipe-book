import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";
import { keepPhoneSaved, reminderPhoneOn, turnOffReminders, turnOnReminders } from "../cook/push";
import { useLive } from "./api";
import { addDays, fromIso } from "./week";
import { Sheet } from "./Sheet";

/*
 * Busy nights (soccer season): Owner and Editor mark weekdays as busy every week (with an on/off switch
 * for the season) and single days too. Busy days show ⚽ and the picker lists ⚡ Quick and 🍲 Slow cooker
 * recipes first. Also here: dinner time and who gets the morning slow-cooker reminder (sent by the
 * timer-push job, supabase/functions/timer-push/cooker.ts).
 */

export type PlanSettings = {
  /** 1 = Monday … 7 = Sunday */
  busy_weekdays: number[];
  /** The soccer-season switch: off pauses the repeating days (single days still count). */
  busy_on: boolean;
  /** "17:30" */
  dinner_time: string;
  time_zone: string;
  remind_profiles: string[];
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const tz = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
const DEFAULTS: PlanSettings = { busy_weekdays: [], busy_on: true, dinner_time: "17:30", time_zone: "UTC", remind_profiles: [] };

/** "America/Edmonton" -> "Edmonton" */
const placeName = (zone: string) => zone.split("/").pop()!.replace(/_/g, " ");

/** 1 = Monday … 7 = Sunday */
export const weekdayOf = (day: string) => ((fromIso(day).getDay() + 6) % 7) + 1;

/** "17:30" -> "5:30 pm" */
export function niceTime(t: string): string {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

export function useBusyNights(me: Profile, week: string) {
  const [settings, setSettings] = useState<PlanSettings | null>(null);
  /** This week's single days: true = busy, false = a repeating busy day that isn't, this time */
  const [days, setDays] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  // Quick taps: each save starts from the newest settings, saves go one after another, and a reload
  // that started before (or during) a save is ignored, so it can't put older settings back.
  const latest = useRef<PlanSettings | null>(null);
  latest.current = settings;
  const pending = useRef(0);
  const saves = useRef<Promise<unknown>>(Promise.resolve());
  const edits = useRef(0);

  const load = useCallback(async () => {
    if (pending.current > 0) return;
    const at = edits.current;
    const [s, b] = await Promise.all([
      supabase.from("plan_settings").select("busy_weekdays, busy_on, dinner_time, time_zone, remind_profiles").maybeSingle(),
      supabase.from("busy_days").select("day, busy").gte("day", week).lte("day", addDays(week, 6)),
    ]);
    if (s.error || b.error) return setError((s.error ?? b.error)!.message);
    if (pending.current > 0 || edits.current !== at) return; // a save happened meanwhile: its reload follows
    setError(null);
    const row = s.data as PlanSettings | null;
    setSettings(row ? { ...row, dinner_time: String(row.dinner_time).slice(0, 5) } : { ...DEFAULTS, time_zone: tz() });
    setDays(Object.fromEntries(((b.data ?? []) as { day: string; busy: boolean }[]).map((x) => [x.day, x.busy])));
  }, [week]);
  useLive(["plan_settings", "busy_days"], `busy-${week}`, load);

  const repeating = (day: string) => !!settings?.busy_on && !!settings.busy_weekdays.includes(weekdayOf(day));
  const isBusy = (day: string) => days[day] ?? repeating(day);

  /** Runs one save after the others, with reloads held back, then reloads once. */
  function queue<T>(fn: () => PromiseLike<T>): Promise<T> {
    pending.current++;
    edits.current++;
    const run = saves.current.then(() => fn());
    saves.current = run.catch(() => undefined);
    return run.finally(() => {
      pending.current--;
      if (pending.current === 0) void load();
    });
  }

  /** Owner/Editor: busy on this day, or not (just this once). */
  async function toggleDay(day: string): Promise<string | null> {
    const want = !isBusy(day);
    const back = days;
    const next = { ...days };
    if (want === repeating(day)) delete next[day];
    else next[day] = want;
    setDays(next);
    const res = await queue(() =>
      want === repeating(day)
        ? supabase.from("busy_days").delete().eq("household_id", me.household_id).eq("day", day)
        : supabase.from("busy_days").upsert({ household_id: me.household_id, day, busy: want }),
    );
    if (res.error) {
      setDays(back);
      return res.error.message;
    }
    return null;
  }

  /** A change, worked out from the newest settings (so quick taps all count). */
  async function saveSettings(patch: Partial<PlanSettings> | ((cur: PlanSettings) => Partial<PlanSettings>)): Promise<string | null> {
    const cur = latest.current;
    if (!cur) return "Still loading.";
    const back = cur;
    // The time zone stays as saved (it's set from the phone that first saves, or with "Use this phone's").
    const next = { ...cur, ...(typeof patch === "function" ? patch(cur) : patch) };
    latest.current = next;
    setSettings(next);
    const { error } = await queue(() =>
      supabase.from("plan_settings").upsert({ household_id: me.household_id, ...next, updated_by: me.id, updated_at: new Date().toISOString() }),
    );
    if (error) {
      setSettings(back);
      return error.message;
    }
    return null;
  }

  return { settings, error, isBusy, repeating, toggleDay, saveSettings };
}

/** Owner/Editor: the busy weekdays, the season switch, dinner time and the reminder list. */
export function BusySheet({ me, settings, onSave, onClose }: {
  me: Profile;
  settings: PlanSettings;
  onSave: (patch: Partial<PlanSettings> | ((cur: PlanSettings) => Partial<PlanSettings>)) => Promise<string | null>;
  onClose: () => void;
}) {
  const [people, setPeople] = useState<{ id: string; display_name: string; role: string }[] | null>(null);
  const [phones, setPhones] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [time, setTime] = useState(settings.dinner_time);

  const loadPhones = useCallback(async () => {
    const { data } = await supabase.rpc("people_with_phones");
    setPhones(new Set(((data ?? []) as unknown[]).map((x) => (typeof x === "string" ? x : (x as { people_with_phones: string }).people_with_phones))));
  }, []);
  useEffect(() => {
    void supabase
      .from("profiles")
      .select("id, display_name, role")
      .in("role", ["owner", "editor", "kid"])
      .order("display_name")
      .then(({ data, error }) => (error ? setError(error.message) : setPeople(data ?? [])));
    void loadPhones();
  }, [loadPhones]);

  const save = async (patch: Parameters<typeof onSave>[0]) => setError(await onSave(patch));
  const toggleWeekday = (n: number) =>
    void save((s) => ({ busy_weekdays: s.busy_weekdays.includes(n) ? s.busy_weekdays.filter((d) => d !== n) : [...s.busy_weekdays, n].sort() }));
  const togglePerson = (id: string) =>
    void save((s) => ({ remind_profiles: s.remind_profiles.includes(id) ? s.remind_profiles.filter((p) => p !== id) : [...s.remind_profiles, id] }));

  return (
    <Sheet heading="⚽ Busy nights" onClose={onClose}>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-4">
        {error && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">Couldn't save: {error}</p>}

        <section>
          <h3 className="text-xl font-semibold">Busy every week</h3>
          <p className="text-ink-soft">Tap the days with soccer (or anything else). The plan shows ⚽ and puts ⚡ Quick and 🍲 Slow cooker recipes first.</p>
          <div className="mt-3 grid grid-cols-7 gap-1" role="group" aria-label="Busy weekdays">
            {WEEKDAYS.map((name, i) => {
              const on = settings.busy_weekdays.includes(i + 1);
              return (
                <button key={name} type="button" aria-pressed={on} onClick={() => toggleWeekday(i + 1)}
                  className={`flex h-16 min-w-0 flex-col items-center justify-center rounded-xl border-2 text-base font-bold ${
                    on ? "border-[#2F7D4F] bg-[#D8F3DC] text-[#1B4D2E]" : "border-rule bg-white/70 text-ink-soft hover:bg-paper-deep"
                  }`}>
                  <span aria-hidden className="text-xl leading-none">{on ? "⚽" : "·"}</span>
                  {name}
                </button>
              );
            })}
          </div>
          <button type="button" role="switch" aria-checked={settings.busy_on} onClick={() => void save((s) => ({ busy_on: !s.busy_on }))}
            className="tap mt-3 flex min-h-14 w-full items-center gap-3 rounded-xl border-2 border-rule bg-white/70 px-4 text-left hover:bg-paper-deep">
            <span aria-hidden className={`relative inline-block h-8 w-14 shrink-0 rounded-full transition-colors ${settings.busy_on ? "bg-[#2F7D4F]" : "bg-rule"}`}>
              <span className={`absolute top-1 size-6 rounded-full bg-paper shadow transition-[left] ${settings.busy_on ? "left-7" : "left-1"}`} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-semibold">Soccer season {settings.busy_on ? "is on" : "is off"}</span>
              <span className="block text-sm text-ink-soft">{settings.busy_on ? "The days above are busy every week." : "The days above are paused until you switch it back on."}</span>
            </span>
          </button>
          <p className="mt-2 text-sm text-ink-soft">Just one busy day (or a day off)? Tap ⚽ on that day in the plan.</p>
        </section>

        <section>
          <h3 className="text-xl font-semibold"><label htmlFor="dinner-time">Dinner time</label></h3>
          <input id="dinner-time" type="time" step={300} className="field mt-2 h-12 w-40 text-lg" value={time}
            onChange={(e) => {
              const v = e.target.value;
              setTime(v);
              // Saved as soon as it's a whole time (phones pick it in one go; saves queue up in order).
              if (/^\d{2}:\d{2}$/.test(v) && v !== settings.dinner_time) void save({ dinner_time: v });
            }} />
          <p className="mt-3 text-base">
            <span className="font-semibold">Time zone:</span> {placeName(settings.time_zone)}{" "}
            <span className="text-ink-soft">({settings.time_zone}). Reminders go out by this clock.</span>
          </p>
          {settings.time_zone !== tz() && (
            <button type="button" className="btn-ghost mt-2 h-12" onClick={() => void save({ time_zone: tz() })}>
              Use this phone's time zone ({placeName(tz())})
            </button>
          )}
        </section>

        <section>
          <h3 className="text-xl font-semibold">🍲 Slow-cooker reminder</h3>
          <p className="text-ink-soft">
            On the morning of a day with a 🍲 recipe on the plan: “Start the Beef Stew by 9:30 to eat at {niceTime(settings.dinner_time).replace(/ [ap]m$/, "")}”. Who gets it?
          </p>
          {!people && !error && <p className="mt-2 text-ink-soft" role="status">Loading…</p>}
          <ul className="mt-2 space-y-2">
            {people?.map((p) => {
              const on = settings.remind_profiles.includes(p.id);
              return (
                <li key={p.id}>
                  <button type="button" role="checkbox" aria-checked={on} onClick={() => togglePerson(p.id)}
                    className={`tap flex min-h-14 w-full items-center gap-3 rounded-xl border-2 px-4 text-left ${on ? "border-accent bg-accent/10" : "border-rule bg-white/70 hover:bg-paper-deep"}`}>
                    <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-md border-2 text-lg font-bold ${on ? "border-accent bg-accent text-paper" : "border-rule bg-white"}`}>{on ? "✓" : ""}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-semibold">{p.display_name}{p.id === me.id ? " (you)" : ""}</span>
                      <span className="block text-sm text-ink-soft">{phones.has(p.id) ? "📱 Phone set up" : "No phone set up yet: they tap “Turn on notifications” on their phone (here, or for Cook mode timers)"}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-3">
            <ReminderPhone onChange={() => void loadPhones()} />
          </div>
        </section>
      </div>
    </Sheet>
  );
}

/** "Turn on notifications" for the person signed in (a tap, so the phone can ask). Covers Cook mode timers too. */
export function ReminderPhone({ onChange, hideWhenOn = false, intro }: {
  onChange?: () => void;
  /** On the plan: only while this phone still needs setting up */
  hideWhenOn?: boolean;
  intro?: string;
}) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    // A phone that already allows notifications (e.g. from Cook mode) is saved without another tap.
    void keepPhoneSaved().then(reminderPhoneOn).then((v) => {
      setOn(v);
      if (v) onChange?.();
    });
  }, []);

  async function flip() {
    setBusy(true);
    setMsg(null);
    const err = on ? await turnOffReminders() : await turnOnReminders();
    setBusy(false);
    if (err) setMsg(err);
    else {
      setOn(!on);
      onChange?.();
    }
  }

  if (on === null || (hideWhenOn && on && !msg)) return null;
  return (
    <div className={`rounded-xl bg-paper-deep/60 p-3 ${intro ? "mt-4 border-2 border-[#EA6A1F]/40 bg-[#FFE9D6]/70" : ""}`}>
      {intro && !on && <p className="mb-2 text-lg font-semibold">{intro} Turn it on for this phone:</p>}
      {on ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 font-semibold">✓ Notifications are on for this phone: slow-cooker reminders, kids' requests (for Owner and Editors) and Cook mode timers.</p>
          <button type="button" className="btn-ghost h-12" disabled={busy} onClick={() => void flip()}>Turn off (timers stay on)</button>
        </div>
      ) : (
        <button type="button" className="btn-primary h-12 w-full text-lg sm:w-auto" disabled={busy} onClick={() => void flip()}>
          🔔 {busy ? "Setting up…" : "Turn on notifications on this phone"}
        </button>
      )}
      {msg && <p role="alert" className="mt-2 text-accent">{msg}</p>}
    </div>
  );
}
