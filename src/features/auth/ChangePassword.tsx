import { useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { signOut } from "../../lib/signOut";
import { useAuth } from "../../lib/auth";

const MIN = 8;

/** First sign-in with a temporary password (or after a reset): choose your own before opening the book. */
export function ChangePassword() {
  const { profile, refreshProfile } = useAuth();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < MIN) return setError(`Use at least ${MIN} letters, numbers or symbols.`);
    if (password !== again) return setError("The two passwords aren't the same. Type them again.");
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setBusy(false);
      return setError(
        /different from the old|same/i.test(error.message)
          ? "Pick a new password, not the temporary one."
          : /weak|short|characters/i.test(error.message)
            ? "That password is too easy to guess. Try a longer one."
            : `Couldn't save it: ${error.message}`,
      );
    }
    const { error: flagError } = await supabase.rpc("password_changed");
    setBusy(false);
    if (flagError) return setError(`Your password is saved, but the book couldn't note it: ${flagError.message}`);
    await refreshProfile();
  }

  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-rule bg-white/50 p-6 shadow-sm sm:p-8">
        <p className="text-sm font-semibold uppercase tracking-widest text-accent">Welcome{profile ? `, ${profile.display_name}` : ""}!</p>
        <h1 className="mt-1 text-3xl font-semibold sm:text-4xl">Choose your password</h1>
        <p className="mt-2 text-ink-soft">
          You signed in with a temporary password. Pick your own now — only you will know it.
        </p>

        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="new-password" className="label">New password</label>
            <input id="new-password" type={show ? "text" : "password"} autoComplete="new-password" required minLength={MIN}
              className="field h-12 text-lg" value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className="mt-1 text-sm text-ink-soft">At least {MIN} characters.</p>
          </div>
          <div>
            <label htmlFor="again" className="label">Type it again</label>
            <input id="again" type={show ? "text" : "password"} autoComplete="new-password" required
              className="field h-12 text-lg" value={again} onChange={(e) => setAgain(e.target.value)} />
          </div>
          <label className="flex min-h-12 cursor-pointer items-center gap-3 text-base">
            <input type="checkbox" className="size-6 accent-[var(--color-accent)]" checked={show} onChange={(e) => setShow(e.target.checked)} />
            Show the passwords
          </label>
          {error && <p role="alert" className="rounded-lg bg-accent/10 p-3 text-accent">{error}</p>}
          <button type="submit" disabled={busy} className="btn-primary h-14 w-full text-lg">
            {busy ? "Saving…" : "Save and open the book"}
          </button>
        </form>
        <button type="button" className="tap mt-4 w-full rounded-lg text-ink-soft underline-offset-4 hover:underline"
          onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </div>
  );
}
