import { useAuth } from "../../lib/auth";
import { supabase } from "../../lib/supabase";

export function NotLinked({ email }: { email: string }) {
  const { refreshProfile, profileError } = useAuth();
  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-lg rounded-2xl border border-rule bg-white/50 p-6 sm:p-8">
        <h1 className="text-3xl font-semibold">You're signed in</h1>
        <p className="mt-3">
          Signed in as <strong>{email}</strong>, but this login isn't linked to the family book yet.
        </p>
        <p className="mt-3 text-ink-soft">
          The book owner links new logins in Supabase (see SETUP.md, Part 7). Once that's done, tap “Check again”.
        </p>
        {profileError && <p className="mt-3 text-accent">{profileError}</p>}
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" className="btn-primary" onClick={() => void refreshProfile()}>Check again</button>
          <button type="button" className="btn-ghost" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </div>
    </div>
  );
}
