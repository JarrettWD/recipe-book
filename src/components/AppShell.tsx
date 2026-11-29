import { NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { SignIn } from "../features/auth/SignIn";
import { NotLinked } from "../features/auth/NotLinked";

export function AppShell() {
  const { loading, session, profile } = useAuth();
  const location = useLocation();
  const inCookMode = location.pathname.startsWith("/cook/");

  if (loading) {
    return <div className="grid min-h-dvh place-items-center text-ink-soft">Opening the book…</div>;
  }
  if (!session) return <SignIn />;
  if (!profile) return <NotLinked email={session.user.email ?? ""} />;
  if (inCookMode) return <Outlet />;

  const tab = ({ isActive }: { isActive: boolean }) =>
    `tap inline-flex items-center rounded-lg px-3 font-semibold ${
      isActive ? "bg-accent text-paper" : "text-ink hover:bg-paper-deep"
    }`;

  return (
    // Short screens: the whole page scrolls, so the header scrolls away with the recipe.
    <div className="flex h-svh flex-col short:h-auto short:min-h-svh">
      <header className="z-30 shrink-0 border-b border-rule bg-paper pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-1.5">
          <h1 className="mr-auto truncate font-display text-xl font-semibold text-accent sm:text-2xl">
            <span className="sm:hidden">Recipe Book</span>
            <span className="hidden sm:inline">Family Recipe Book</span>
          </h1>
          <nav className="flex items-center gap-1">
            <NavLink to="/book" className={tab}>Book</NavLink>
            <NavLink to="/import" className={tab}>Import</NavLink>
            <button
              type="button"
              className="tap rounded-lg px-3 whitespace-nowrap text-ink-soft hover:bg-paper-deep"
              onClick={() => supabase.auth.signOut()}
              aria-label="Sign out"
            >
              Sign out
            </button>
          </nav>
        </div>
      </header>
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto short:flex-none short:overflow-visible">
        <Outlet />
      </main>
    </div>
  );
}
