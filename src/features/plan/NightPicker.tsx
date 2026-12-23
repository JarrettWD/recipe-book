import { useState } from "react";
import { Sheet } from "./Sheet";
import { dayLabel, nightLabel, requestNights } from "./week";

/*
 * "Which night?" for a dinner request: "Any night" (unless they choose), or one of the next 14 days.
 */

export function NightChips({ value, onChange }: { value: string | null; onChange: (day: string | null) => void }) {
  const chip = (on: boolean) =>
    `tap flex min-h-14 flex-col items-center justify-center rounded-2xl border-2 px-1 text-lg leading-tight font-bold whitespace-nowrap ${
      on ? "border-[#2F7D4F] bg-[#2F7D4F] text-white" : "border-rule bg-white hover:bg-paper-deep"
    }`;
  return (
    <div role="group" aria-label="Which night?" className="grid grid-cols-4 gap-2 sm:grid-cols-7">
      <button type="button" aria-pressed={!value} onClick={() => onChange(null)} className={`${chip(!value)} col-span-full`}>
        {!value && "✓ "}Any night
      </button>
      {requestNights().map((day, i) => (
        <button key={day} type="button" aria-pressed={value === day} aria-label={i ? dayLabel(day, "long") : `Tonight, ${dayLabel(day, "long")}`} onClick={() => onChange(day)} className={chip(value === day)}>
          {nightLabel(day)}
          {i === 0 && <span className="text-sm font-semibold">Tonight</span>}
        </button>
      ))}
    </div>
  );
}

/** The picker on its own sheet: after choosing what to ask for, or to change the night of a waiting request. */
export function NightSheet({ heading, start = null, action, onDone, onClose }: {
  heading: string;
  start?: string | null;
  /** The button's words */
  action: string;
  onDone: (day: string | null) => void;
  onClose: () => void;
}) {
  const [day, setDay] = useState(start);
  return (
    <Sheet heading="Which night?" onClose={onClose} fit
      footer={
        <div className="shrink-0 border-t border-rule px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" className="btn-primary min-h-16 w-full text-xl" onClick={() => onDone(day)}>{action}</button>
        </div>
      }>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <p className="mb-3 text-lg font-semibold break-words">{heading}</p>
        <NightChips value={day} onChange={setDay} />
      </div>
    </Sheet>
  );
}
