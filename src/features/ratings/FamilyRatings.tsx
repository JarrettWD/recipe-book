import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FamilyMember, Rating } from "../../lib/types";
import { familyAverage, isKidApproved, useRatings } from "./RatingsProvider";
import { WhoLikes } from "../tastes/TasteBits";
import { RequestButton } from "../plan/RequestButton";
import type { RecipeForTaste } from "../tastes/match";

/*
 * The "Family ratings" card on every recipe page.
 *
 * Its height never depends on the ratings themselves (only on the number of family members and the
 * page width), because tablet/laptop pages are measured once and must not overflow when someone taps
 * a star. So: fixed-height rows, the comment shown on one truncated line, the sticker and average in
 * lines that are always there, and the comment editor in a pop-up outside the page.
 *
 * Every tappable thing is a real <button> whose icon ignores pointer events: page-flip only lets a
 * tap through when the element touched is itself a button.
 */

const STAR_PATH = "M12 2.6l2.87 5.98 6.58.83-4.84 4.55 1.24 6.52L12 17.3l-5.85 3.18 1.24-6.52-4.84-4.55 6.58-.83z";

export function FamilyRatings({ recipeId, recipe }: { recipeId: string; /** For "Who'll like this?" */ recipe?: RecipeForTaste }) {
  const { members, canRateMember, ratingsFor, save } = useRatings();
  const [editing, setEditing] = useState<FamilyMember | null>(null);
  const headingId = useId();
  if (members.length === 0) return null;

  const ratings = ratingsFor(recipeId);
  const average = familyAverage(ratings, members);
  const approved = isKidApproved(ratings, members);

  return (
    <section aria-labelledby={headingId} className="@container rounded-xl border border-rule bg-white/45 p-3 sm:p-4">
      <div className="flex h-9 items-center justify-between gap-2">
        <h3 id={headingId} className="font-display text-xl font-semibold">Family ratings</h3>
        {approved && <KidApprovedSticker />}
      </div>
      <p className="h-6 truncate text-sm text-ink-soft" aria-live="polite">
        {average ? (
          <>
            <span className="font-semibold text-ink">★ {average.avg.toFixed(1)}</span> family average ·{" "}
            {average.count} of {members.length} rated
          </>
        ) : (
          "No ratings yet"
        )}
      </p>

      <ul className="divide-y divide-rule/70">
        {members.map((m) => {
          const r = ratings[m.id];
          const canRate = canRateMember(m.id);
          return (
            <li
              key={m.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 @sm:h-14 @sm:grid-cols-[minmax(0,1fr)_auto_auto]"
            >
              <div className="col-start-1 row-start-1 flex h-11 min-w-0 items-center gap-2 @sm:h-auto @sm:flex-col @sm:items-start @sm:gap-0">
                <span className="max-w-full shrink-0 truncate text-lg font-semibold">{m.display_name}</span>
                {r?.comment && (
                  <span className="min-w-0 truncate text-sm text-ink-soft italic @sm:max-w-full">“{r.comment}”</span>
                )}
              </div>

              {canRate && (
                <button
                  type="button"
                  className="tap col-start-2 row-start-1 grid place-items-center rounded-lg text-ink-soft hover:bg-paper-deep @sm:col-start-3"
                  aria-label={r?.comment ? `Edit ${m.display_name}'s comment` : `Add a comment for ${m.display_name}`}
                  title={r?.comment ? "Edit comment" : "Add a comment"}
                  onClick={() => setEditing(m)}
                >
                  <CommentIcon filled={!!r?.comment} />
                </button>
              )}

              <Stars
                label={`${m.display_name}'s rating`}
                value={r?.stars ?? 0}
                onPick={canRate ? (n) => void save(recipeId, m.id, n, r?.comment ?? null) : undefined}
                className="col-span-2 row-start-2 h-12 justify-between @sm:col-span-1 @sm:col-start-2 @sm:row-start-1 @sm:h-auto @sm:justify-start"
                buttonClassName="h-12 max-w-16 flex-1 @sm:size-11 @sm:flex-none"
              />
            </li>
          );
        })}
      </ul>

      {recipe && <WhoLikes recipe={recipe} />}
      {recipe && <RequestButton recipeId={recipeId} className="mt-3" />}

      {editing && (
        <RatingDialog recipeId={recipeId} member={editing} rating={ratings[editing.id]} onClose={() => setEditing(null)} />
      )}
    </section>
  );
}

function Stars({
  label,
  value,
  onPick,
  className = "",
  buttonClassName = "",
  big,
}: {
  label: string;
  value: number;
  /** Without it the stars are read-only. */
  onPick?: (stars: number) => void;
  className?: string;
  buttonClassName?: string;
  big?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} aria-readonly={!onPick || undefined} className={`flex ${className}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={n === value}
          aria-label={`${n} star${n > 1 ? "s" : ""}`}
          aria-disabled={!onPick || undefined}
          onClick={onPick ? () => n !== value && onPick(n) : undefined}
          className={`tap grid place-items-center rounded-lg transition-transform ${
            onPick ? "cursor-pointer hover:bg-paper-deep active:scale-90" : "cursor-default"
          } ${buttonClassName}`}
        >
          <svg aria-hidden viewBox="0 0 24 24" className={`pointer-events-none ${big ? "size-10" : "size-8"}`}>
            <path
              d={STAR_PATH}
              strokeWidth={1.6}
              strokeLinejoin="round"
              className={n <= value ? "fill-[#C08A12] stroke-[#9A6C08]" : "fill-transparent stroke-[#9C8A6A]"}
            />
          </svg>
        </button>
      ))}
    </div>
  );
}

function KidApprovedSticker() {
  return (
    <span className="inline-flex shrink-0 -rotate-3 items-center gap-1 rounded-full border-2 border-[#2F7D4F] bg-[#E3F2E7] px-2.5 py-0.5 text-sm font-bold text-[#1E5C38] shadow-sm">
      <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-current">
        <path d={STAR_PATH} />
      </svg>
      Kid-approved
    </span>
  );
}

function CommentIcon({ filled }: { filled: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none size-6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round">
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5z" className={filled ? "fill-current/15" : ""} />
      {filled && <path d="M8 8.5h8M8 11.5h5" strokeLinecap="round" />}
    </svg>
  );
}

const MAX_COMMENT = 140;

/** Pop-up for one person's stars and short comment. Lives outside the book so typing works on tablets. */
function RatingDialog({
  recipeId,
  member,
  rating,
  onClose,
}: {
  recipeId: string;
  member: FamilyMember;
  rating: Rating | undefined;
  onClose: () => void;
}) {
  const { save, remove } = useRatings();
  const ref = useRef<HTMLDialogElement>(null);
  const [stars, setStars] = useState(rating?.stars ?? 0);
  const [comment, setComment] = useState(rating?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const commentId = useId();

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!stars) return;
    setBusy(true);
    const ok = await save(recipeId, member.id, stars, comment);
    setBusy(false);
    if (ok) ref.current?.close();
  }

  async function removeRating() {
    setBusy(true);
    const ok = await remove(recipeId, member.id);
    setBusy(false);
    if (ok) ref.current?.close();
  }

  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl bg-paper p-5 text-ink shadow-xl backdrop:bg-ink/40"
    >
      <form onSubmit={submit}>
        <h2 id={titleId} className="font-display text-2xl font-semibold">
          {member.display_name}'s rating
        </h2>

        <Stars label={`${member.display_name}'s stars`} value={stars} onPick={setStars} big className="mt-3 justify-between" buttonClassName="size-14" />
        {!stars && <p className="mt-1 text-sm text-ink-soft">Pick the stars first.</p>}

        <label htmlFor={commentId} className="label mt-4">Short comment (optional)</label>
        <textarea
          id={commentId}
          rows={2}
          maxLength={MAX_COMMENT}
          className="field resize-none"
          placeholder="Loved the crispy bits!"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <p className="mt-1 text-right text-xs text-ink-soft">
          {comment.length}/{MAX_COMMENT}
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="submit" className="btn-primary" disabled={busy || !stars}>
            {busy ? "Saving…" : "Save"}
          </button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => ref.current?.close()}>
            Cancel
          </button>
          {rating && (
            <button type="button" className="btn ml-auto text-accent hover:bg-paper-deep" disabled={busy} onClick={removeRating}>
              Remove rating
            </button>
          )}
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
