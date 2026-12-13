import { useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";

/**
 * Sign in only: logins are made by the book's owner on the People screen (with a temporary password
 * that must be changed at the first sign-in), so there's no "Create an account" here.
 */
export function SignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(/invalid/i.test(error.message) ? "That email and password don't match. Check them and try again." : error.message);
  }

  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-rule bg-white/50 p-6 shadow-sm sm:p-8">
        <p className="text-sm font-semibold uppercase tracking-widest text-accent">The Deschamps Kitchen</p>
        <h1 className="mt-1 text-3xl font-semibold sm:text-4xl">Family Recipe Book</h1>
        <p className="mt-2 text-ink-soft">Sign in to open the book.</p>

        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="email" className="label">Email</label>
            <input id="email" type="email" autoComplete="email" required className="field h-12 text-lg"
              value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <label htmlFor="password" className="label">Password</label>
            <div className="flex gap-2">
              <input id="password" type={show ? "text" : "password"} required className="field h-12 text-lg"
                autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" className="btn-ghost h-12 shrink-0 px-3 text-base" onClick={() => setShow((s) => !s)} aria-pressed={show}>
                {show ? "Hide" : "Show"}
              </button>
            </div>
          </div>
          {error && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
          <button type="submit" disabled={busy} className="btn-primary h-14 w-full text-lg">
            {busy ? "Please wait…" : "Sign in"}
          </button>
        </form>

        <button type="button" className="tap mt-4 w-full rounded-lg text-accent underline-offset-4 hover:underline"
          aria-expanded={forgot} onClick={() => setForgot((f) => !f)}>
          Forgot password?
        </button>
        {forgot && (
          <p role="status" className="mt-2 rounded-lg bg-paper-deep/60 p-3 text-ink">
            Ask the book's owner to reset it. They'll give you a temporary password, and you'll choose your own the
            next time you sign in.
          </p>
        )}
      </div>
    </div>
  );
}
