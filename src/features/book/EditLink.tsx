import { Link } from "react-router";
import { canEdit, useAuth } from "../../lib/auth";

/**
 * "Edit" button on a recipe page, for owners/editors only. The icon ignores pointer events so a tap
 * on the book page lands on the <a> itself, which page-flip lets through.
 */
export function EditLink({ recipeId, title }: { recipeId: string; title: string }) {
  const { profile } = useAuth();
  if (!canEdit(profile)) return null;
  return (
    <Link
      to={`/recipe/${recipeId}/edit`}
      aria-label={`Edit ${title}`}
      className="tap inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rule bg-paper px-3 text-base font-semibold tracking-normal text-ink normal-case hover:bg-paper-deep"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none size-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 20h4L19 9a2.83 2.83 0 0 0-4-4L4 16v4Z" />
        <path d="m13.5 6.5 4 4" />
      </svg>
      Edit
    </Link>
  );
}
