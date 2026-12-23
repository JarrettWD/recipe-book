import { useState } from "react";
import { useAuth } from "../../lib/auth";
import { useRatings } from "../ratings/RatingsProvider";
import { NightSheet } from "./NightPicker";

/**
 * Kids only: "Request this!" asks a grown-up to put the recipe on the meal plan (it shows on
 * "This week"), for the night they choose. Tap again to take it back. Same height either way, so book pages stay measured.
 * The label ignores pointer events, so page-flip lets the tap through.
 */
export function RequestButton({ recipeId, className = "" }: { recipeId: string; className?: string }) {
  const { profile } = useAuth();
  const { requested, toggleRequest } = useRatings();
  const [choosing, setChoosing] = useState(false);
  if (profile?.role !== "kid") return null;
  const on = requested.has(recipeId);
  return (
    <>
    <button
      type="button"
      aria-pressed={on}
      onClick={() => (on ? void toggleRequest(recipeId) : setChoosing(true))}
      className={`tap flex h-14 w-full items-center justify-center gap-2 rounded-xl border-2 text-lg font-bold ${
        on ? "border-[#2F7D4F] bg-[#E3F2E7] text-[#1E5C38]" : "border-accent bg-accent text-paper hover:bg-[#8d3b18]"
      } ${className}`}
    >
      <span aria-hidden className="pointer-events-none text-2xl leading-none">{on ? "✓" : "🙋"}</span>
      <span className="pointer-events-none">{on ? "Requested! (tap to take back)" : "Request this!"}</span>
    </button>
    {choosing && (
      <NightSheet heading="When would you like it?" action="🙋 Ask for it!" onClose={() => setChoosing(false)}
        onDone={(day) => {
          setChoosing(false);
          void toggleRequest(recipeId, day);
        }} />
    )}
    </>
  );
}
