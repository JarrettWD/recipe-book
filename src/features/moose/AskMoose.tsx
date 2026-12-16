import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { canEdit, useAuth } from "../../lib/auth";
import type { FamilyNote } from "../../lib/types";
import { PageSheet } from "../../components/PageSheet";
import { DancingMoose } from "../spin/Moose";

/*
 * "Ask Moose": a cooking helper for the recipe on screen. The button opens a chat sheet; the
 * ask-moose Edge Function knows the recipe and answers. The chat lives only in this component, so it
 * is gone when you leave the recipe (give it key={recipeId} so turning the page starts afresh).
 * Nothing is saved, except an answer an owner/editor chooses to keep as a family note.
 */

const STARTERS = [
  "Substitute an ingredient",
  "Make it in the slow cooker",
  "Halve or double it",
  "What can I prep ahead?",
  "How do I know it's done?",
];

interface Msg {
  role: "user" | "moose";
  text: string;
  /** Moose's answers only: saved as a family note */
  saved?: boolean;
  /** Moose's own messages (limit reached), not answers from Claude: not sent back, can't be saved */
  local?: boolean;
}

type Variant = "bar" | "fab" | "float" | "header";

const BUTTON: Record<Variant, string> = {
  // Phone: beside "Start cooking" in the bottom bar
  bar: "tap grid size-14 shrink-0 place-items-center rounded-xl border-2 border-[#7A5A3A]/40 bg-[#F4E6CF] hover:bg-[#EBD7B5]",
  // Short phone: round floating button beside the flame
  fab: "grid size-14 place-items-center rounded-full border-2 border-[#7A5A3A]/40 bg-[#F4E6CF] shadow-lg hover:bg-[#EBD7B5]",
  // Tablet / laptop: a floating pill in the corner
  float:
    "fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 flex h-16 items-center gap-2 rounded-full border-2 border-[#7A5A3A]/40 bg-[#F4E6CF] pr-6 pl-3 text-lg font-semibold text-ink shadow-lg hover:bg-[#EBD7B5]",
  // Cook mode header
  header: "tap flex min-h-12 items-center gap-1.5 rounded-xl border-2 border-[#7A5A3A]/40 bg-[#F4E6CF] pr-4 pl-2 text-lg font-semibold text-ink hover:bg-[#EBD7B5]",
};

export function AskMooseButton({
  recipeId,
  recipeTitle,
  variant,
  onNoteSaved,
}: {
  recipeId: string;
  recipeTitle: string;
  variant: Variant;
  /** Called after "Save as family note", so the page can show it */
  onNoteSaved?: (recipeId: string, note: FamilyNote) => void;
}) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [remaining, setRemaining] = useState<number | null>(null);
  const withLabel = variant === "float" || variant === "header";

  return (
    <>
      <button type="button" className={BUTTON[variant]} onClick={() => setOpen(true)} aria-label="Ask Chef Moose, the cooking helper" title="Ask Chef Moose">
        <DancingMoose mode="still" className={variant === "header" ? "size-10" : "size-12"} />
        {/* Cook mode on a phone: just the name, so it fits beside the other buttons */}
        {withLabel && <span className="whitespace-nowrap"><span className={variant === "header" ? "max-sm:hidden" : ""}>Ask </span>Chef Moose</span>}
      </button>
      {open && (
        <MooseSheet
          recipeId={recipeId}
          recipeTitle={recipeTitle}
          msgs={msgs}
          setMsgs={setMsgs}
          remaining={remaining}
          setRemaining={setRemaining}
          onNoteSaved={onNoteSaved}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function MooseSheet({
  recipeId,
  recipeTitle,
  msgs,
  setMsgs,
  remaining,
  setRemaining,
  onNoteSaved,
  onClose,
}: {
  recipeId: string;
  recipeTitle: string;
  msgs: Msg[];
  setMsgs: React.Dispatch<React.SetStateAction<Msg[]>>;
  remaining: number | null;
  setRemaining: (n: number) => void;
  onNoteSaved?: (recipeId: string, note: FamilyNote) => void;
  onClose: () => void;
}) {
  const { profile } = useAuth();
  const editor = canEdit(profile);
  const listRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limitHit, setLimitHit] = useState(false);
  const [savingAt, setSavingAt] = useState<number | null>(null);
  const inputId = useId();

  // A new question or an error: go to the end. An answer: go to where it starts, so a long one reads from the top.
  const lastRole = msgs.at(-1)?.role;
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const answer = lastRole === "moose" && !busy && !error ? el.querySelector<HTMLElement>("[data-last]") : null;
    const top = answer ? answer.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 12 : el.scrollHeight;
    if (msgs.length || busy || error) el.scrollTo({ top, behavior: "smooth" });
  }, [msgs.length, lastRole, busy, error]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy || limitHit) return;
    const chat: Msg[] = [...msgs, { role: "user", text: q }];
    setMsgs(chat);
    setText("");
    setError(null);
    setBusy(true);
    const { data, error } = await supabase.functions.invoke<{ answer: string; remaining: number }>("ask-moose", {
      body: {
        recipeId,
        messages: chat.filter((m) => !m.local).map(({ role, text }) => ({ role, text })),
      },
    });
    setBusy(false);
    if (!error && data) {
      setMsgs((m) => [...m, { role: "moose", text: data.answer }]);
      setRemaining(data.remaining);
      return;
    }
    let message = "Chef Moose couldn't answer just now. Check the connection and try again.";
    let limit = false;
    const ctx = (error as { context?: Response } | null)?.context;
    if (ctx && typeof ctx.json === "function") {
      try {
        const body = await ctx.json();
        message = body.error ?? message;
        limit = !!body.limitReached;
      } catch {
        /* not JSON */
      }
    }
    if (limit) {
      setLimitHit(true);
      setRemaining(0);
      setMsgs((m) => [...m, { role: "moose", text: message, local: true }]);
    } else {
      // Put the question back so it can be sent again.
      setMsgs((m) => m.slice(0, -1));
      setText(q);
      setError(message);
    }
  }

  async function saveNote(i: number) {
    const m = msgs[i];
    if (!profile || m.saved) return;
    setSavingAt(i);
    setError(null);
    const { data, error } = await supabase
      .from("family_notes")
      .insert({ recipe_id: recipeId, author_id: profile.id, body: m.text })
      .select("id, body, created_at")
      .single();
    setSavingAt(null);
    if (error) return setError(`Couldn't save the note: ${error.message}`);
    setMsgs((all) => all.map((x, j) => (j === i ? { ...x, saved: true } : x)));
    onNoteSaved?.(recipeId, data as FamilyNote);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void ask(text);
  }

  const firstName = profile?.display_name ?? "there";

  return (
    <PageSheet
      heading="Ask Chef Moose"
      sub={`About ${recipeTitle}`}
      icon={<DancingMoose mode={busy ? "dance" : "still"} className="size-14 shrink-0 short:size-10" />}
      headerClass="bg-[#F4E6CF]"
      closeLabel="Close Chef Moose"
      onClose={onClose}
      scrollRef={listRef}
      footer={
        <>
        <form onSubmit={submit} className="flex items-end gap-2">
          <label htmlFor={inputId} className="sr-only">Your question for Chef Moose</label>
          <textarea
            id={inputId}
            rows={1}
            maxLength={600}
            value={text}
            disabled={limitHit}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void ask(text);
              }
            }}
            placeholder={limitHit ? "Chef Moose is napping until tomorrow" : "Ask Chef Moose…"}
            className="field field-sizing-content max-h-32 min-h-14 flex-1 resize-none py-2.5 text-lg"
          />
          <button type="submit" className="btn-primary h-14 shrink-0 px-5 text-lg" disabled={busy || limitHit || !text.trim()}>
            Ask
          </button>
        </form>
        {remaining != null && remaining <= 5 && !limitHit && (
          <p className="mt-1.5 text-sm text-ink-soft">
            {remaining === 0 ? "That was your last question for today." : `${remaining} question${remaining === 1 ? "" : "s"} left today.`}
          </p>
        )}
        </>
      }
    >
      <div className="space-y-3" aria-live="polite">
        <Bubble role="moose">
          Hi {firstName}! I'm Chef Moose 🫎 I know this recipe inside out. Ask me anything, or tap a question below.
        </Bubble>
        {msgs.map((m, i) => (
          <div key={i} data-last={i === msgs.length - 1 || undefined}>
            <Bubble role={m.role}>{m.text}</Bubble>
            {m.role === "moose" && !m.local && editor && (
              <div className="mt-1 ml-1">
                {m.saved ? (
                  <span className="inline-flex min-h-11 items-center text-base font-semibold text-[#2F7D4F]">✓ Saved to Family notes</span>
                ) : (
                  <button type="button" className="tap inline-flex items-center rounded-lg px-2 text-base font-semibold text-accent underline-offset-4 hover:bg-paper-deep hover:underline"
                    disabled={savingAt != null} onClick={() => void saveNote(i)}>
                    {savingAt === i ? "Saving…" : "Save as family note"}
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {busy && (
          <Bubble role="moose">
            <span className="inline-flex items-center gap-1 text-ink-soft">
              Chef Moose is thinking
              <span className="animate-pulse">…</span>
            </span>
          </Bubble>
        )}
        {error && <p role="alert" className="rounded-xl bg-accent/10 p-3 text-accent">{error}</p>}
      </div>
      {!busy && !limitHit && (
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Quick questions">
          {STARTERS.map((s) => (
            <button key={s} type="button" onClick={() => void ask(s)}
              className="tap rounded-full border-2 border-[#7A5A3A]/30 bg-[#F4E6CF] px-4 text-base font-semibold hover:bg-[#EBD7B5]">
              {s}
            </button>
          ))}
        </div>
      )}
    </PageSheet>
  );
}

function Bubble({ role, children }: { role: Msg["role"]; children: React.ReactNode }) {
  const mine = role === "user";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-lg leading-snug wrap-anywhere whitespace-pre-line ${
          mine ? "rounded-br-md bg-accent text-paper" : "rounded-bl-md border border-rule bg-white/70"
        }`}
      >
        {children}
      </div>
    </div>
  );
}
