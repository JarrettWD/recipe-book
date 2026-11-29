import { useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";

export function SignIn() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } =
      mode === "signin"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    setBusy(false);
    if (error) setError(error.message);
  }

  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-rule bg-white/50 p-6 shadow-sm sm:p-8">
        <p className="text-sm font-semibold uppercase tracking-widest text-accent">The Deschamps Kitchen</p>
        <h1 className="mt-1 text-3xl font-semibold sm:text-4xl">Family Recipe Book</h1>
        <p className="mt-2 text-ink-soft">
          {mode === "signin" ? "Sign in to open the book." : "Create your login for the family book."}
        </p>

        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="email" className="label">Email</label>
            <input id="email" type="email" autoComplete="email" required className="field"
              value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <label htmlFor="password" className="label">Password</label>
            <input id="password" type="password" required minLength={6} className="field"
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {error && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
          <button type="submit" disabled={busy} className="btn-primary w-full text-lg">
            {busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Sign up"}
          </button>
        </form>

        <button type="button" className="tap mt-4 w-full rounded-lg text-accent underline-offset-4 hover:underline"
          onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(null); }}>
          {mode === "signin" ? "New here? Create an account" : "Already have an account? Sign in"}
        </button>
      </div>
    </div>
  );
}
