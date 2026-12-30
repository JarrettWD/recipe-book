import type { ReactNode } from "react";
import { credits, linkProblem, tidyLink, tidySourceName } from "../lib/sourceSite";
import type { SourceDraft } from "../lib/recipeSource";

/** "Where's it from?": the source's name and link, and how the credit will look in the book. */
export function SourceFields({ value, onChange, hint, children }: {
  value: SourceDraft;
  onChange: (v: SourceDraft) => void;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  const wrong = linkProblem(value.link);
  const credit = credits([{ kind: "url", url: tidyLink(value.link), source_name: tidySourceName(value.name) }])[0];
  return (
    <div className="space-y-3">
      {hint && <p className="text-sm text-ink-soft">{hint}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="source-name">Name</label>
          <input id="source-name" className="field" maxLength={80} placeholder="A blog, cookbook or magazine" value={value.name}
            onChange={(e) => onChange({ ...value, name: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="source-link">Link (optional)</label>
          <input id="source-link" className="field" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder="www.example.com/recipe" value={value.link} aria-invalid={!!wrong} aria-describedby="source-shows"
            onChange={(e) => onChange({ ...value, link: e.target.value })} />
        </div>
      </div>
      <p id="source-shows" className={`text-sm break-words ${wrong ? "font-semibold text-[#B42318]" : "text-ink-soft"}`}>
        {wrong ?? (credit ? <>In the book: <span className="underline decoration-ink-soft/40 underline-offset-4">From {credit.name}{credit.url && " ↗"}</span></> : "Nothing here, so the recipe shows no credit line.")}
      </p>
      {children}
    </div>
  );
}
