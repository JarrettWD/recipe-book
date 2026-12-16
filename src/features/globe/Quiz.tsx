import { useEffect, useState } from "react";
import { Sheet } from "../plan/Sheet";
import { countryByCode, flagOf } from "../passport/countries";
import { sourceName } from "../passport/api";
import { soundOn, wakeAudio } from "../spin/sounds";
import { playFanfare } from "../spin/fanfares";
import { countryQuiz, nightName, type QuizQuestion } from "./api";

/*
 * "Quiz time!" on a country night: 3 multiple-choice questions for the table, checked against Wikipedia like the fun facts. Big answer buttons; confetti for a right answer, and the fact behind
 * every answer. Asking for the quiz counts as one Moose question.
 */

export const CONFETTI = Array.from({ length: 36 }, (_, i) => ({
  x: Math.round(Math.cos((i / 36) * Math.PI * 2) * (90 + ((i * 37) % 110))),
  y: Math.round(Math.sin((i / 36) * Math.PI * 2) * (70 + ((i * 53) % 100)) + 80),
  r: (i * 73) % 540,
  colour: ["#D62839", "#F5B700", "#1D4ED8", "#7B2CBF", "#1E9E4A", "#F77F00"][i % 6],
  delay: (i % 6) * 30,
  round: i % 3 === 0,
}));

export function ConfettiBurst({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute left-1/2 ${className}`}>
      {CONFETTI.map((c, i) => (
        <span
          key={i}
          className={`confetti absolute block ${c.round ? "size-2.5 rounded-full" : "h-3.5 w-2 rounded-sm"}`}
          style={{ background: c.colour, "--x": `${c.x}px`, "--y": `${c.y}px`, "--r": `${c.r}deg`, animationDelay: `${c.delay}ms` } as React.CSSProperties}
        />
      ))}
    </div>
  );
}

const LETTERS = ["A", "B", "C"];

export function QuizSheet({ country, onClose }: { country: string; onClose: () => void }) {
  const c = countryByCode(country);
  const [questions, setQuestions] = useState<QuizQuestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [burst, setBurst] = useState(0);

  async function load() {
    setError(null);
    setQuestions(null);
    setAt(0);
    setPicked(null);
    setScore(0);
    const res = await countryQuiz(country);
    if (res.error) return setError(res.error);
    setQuestions(res.data!.questions);
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country]);

  const q = questions?.[at];
  const done = questions && at >= questions.length;

  function answer(i: number) {
    if (!q || picked != null) return;
    setPicked(i);
    if (i === q.answer) {
      setScore((s) => s + 1);
      setBurst((b) => b + 1);
      if (soundOn() && wakeAudio()) playFanfare("sparkle");
    }
    navigator.vibrate?.(i === q.answer ? [20, 40, 20] : 60);
  }

  return (
    <Sheet heading={`🎤 Quiz time! ${c ? flagOf(c.code) : ""}`} onClose={onClose}>
      <div className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {!questions && !error && (
          <p role="status" className="py-10 text-center text-xl">
            <span aria-hidden className="mb-2 block text-5xl">🫎🔎</span>
            Chef Moose is checking some {c?.name ?? ""} questions on Wikipedia…
          </p>
        )}
        {error && (
          <div className="py-6 text-center">
            <p role="alert" className="rounded-xl bg-accent/10 p-3 text-lg text-accent">{error}</p>
            <button type="button" className="btn-primary mt-4 h-14 text-lg" onClick={() => void load()}>Try again</button>
          </div>
        )}

        {q && (
          <div>
            <p className="text-center text-sm font-semibold tracking-widest text-ink-soft uppercase">
              {nightName(country)} · Question {at + 1} of {questions!.length}
            </p>
            <h3 className="mt-2 text-center font-display text-2xl leading-snug font-semibold sm:text-3xl">{q.q}</h3>
            {picked != null && picked === q.answer && <ConfettiBurst key={burst} className="top-24" />}
            <div className="mt-5 grid gap-3">
              {q.choices.map((choice, i) => {
                const right = picked != null && i === q.answer;
                const wrong = picked === i && i !== q.answer;
                return (
                  <button key={i} type="button" onClick={() => answer(i)} disabled={picked != null && !right && !wrong}
                    aria-pressed={picked === i}
                    className={`tap flex min-h-16 w-full items-center gap-3 rounded-2xl border-[3px] px-4 py-3 text-left text-xl font-semibold transition-colors ${
                      right ? "quiz-right border-[#1E9E4A] bg-[#DDF5E4] text-[#13612D]" : wrong ? "border-[#D62839] bg-[#FDE2E4] text-[#8E1520]" : "border-[#7B2CBF]/40 bg-white hover:border-[#7B2CBF] hover:bg-[#F3EBFF] disabled:opacity-50"
                    }`}>
                    <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-full text-lg font-bold text-white ${right ? "bg-[#1E9E4A]" : wrong ? "bg-[#D62839]" : "bg-[#7B2CBF]"}`}>
                      {right ? "✓" : wrong ? "✗" : LETTERS[i]}
                    </span>
                    {choice}
                  </button>
                );
              })}
            </div>
            {picked != null && (
              <div className="mt-4 rounded-2xl bg-[#FFF3C4] p-4 text-lg" role="status">
                <p className="text-2xl font-bold">{picked === q.answer ? "🎉 Yes! That's right!" : `Nice try! It's “${q.choices[q.answer]}”.`}</p>
                <p className="mt-1">{q.fact}</p>
                <a href={q.source} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center text-base text-accent underline underline-offset-2">
                  From {sourceName(q.source)} ↗
                </a>
                <button type="button" className="btn-primary mt-2 h-14 w-full text-xl" onClick={() => { setPicked(null); setAt((n) => n + 1); }}>
                  {at + 1 < questions!.length ? "Next question →" : "See our score!"}
                </button>
              </div>
            )}
          </div>
        )}

        {done && (
          <div className="relative py-6 text-center">
            {score > 0 && <ConfettiBurst className="top-10" />}
            <p aria-hidden className="text-6xl">{score === questions!.length ? "🏆" : score > 0 ? "🌟" : "🫎"}</p>
            <h3 className="mt-2 font-display text-3xl font-semibold">
              {score} out of {questions!.length}!
            </h3>
            <p className="mt-1 text-lg">
              {score === questions!.length ? `${c?.name ?? "That country"} experts! Amazing!` : score > 0 ? "Great guessing, table!" : "Now you know some new things!"}
            </p>
            <button type="button" className="btn-ghost mt-5 h-14 w-full text-lg" onClick={onClose}>Done</button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
