import { NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { SignIn } from "../features/auth/SignIn";
import { NotLinked } from "../features/auth/NotLinked";
import { WheelIcon } from "./WheelIcon";
import { SearchButton } from "../features/search/Search";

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
    `tap inline-flex items-center rounded-lg px-2.5 font-semibold sm:px-3 ${
      isActive ? "bg-accent text-paper" : "text-ink hover:bg-paper-deep"
    }`;
  // The wheel stands out a little so it's easy to find.
  const spinTab = ({ isActive }: { isActive: boolean }) =>
    `tap inline-flex items-center rounded-lg px-2.5 font-semibold sm:px-3 ${
      isActive ? "bg-accent text-paper" : "bg-[#E3B04B]/25 text-accent hover:bg-[#E3B04B]/40"
    }`;

  return (
    // Short screens: the whole page scrolls, so the header scrolls away with the recipe.
    <div className="flex h-svh flex-col short:h-auto short:min-h-svh">
      <header className="z-30 shrink-0 border-b border-rule bg-paper pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-1.5">
          <h1 className="mr-auto truncate font-display text-lg font-semibold text-accent sm:text-2xl">
            {/* Phones: a small cookbook mark, so the search button fits beside the menu */}
            <span className="sr-only sm:hidden">Family Recipe Book</span>
            <svg aria-hidden viewBox="0 0 24 24" className="size-7 sm:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5v-15Z" />
              <path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7.5h6M9 10.5h4" />
            </svg>
            <span className="hidden sm:inline">Family Recipe Book</span>
          </h1>
          <nav className="flex items-center gap-0.5 sm:gap-1">
            <SearchButton />
            <NavLink to="/book" className={tab}>Book</NavLink>
            <NavLink to="/spin" className={spinTab} aria-label="Spin for dinner">
              <WheelIcon className="size-5" />
              <span className="ml-1.5 sm:hidden">Spin</span>
              <span className="ml-1.5 hidden whitespace-nowrap sm:inline">Spin for dinner</span>
            </NavLink>
            <NavLink to="/import" className={tab}>Import</NavLink>
            <button
              type="button"
              className="tap grid place-items-center rounded-lg px-2 whitespace-nowrap text-ink-soft hover:bg-paper-deep sm:px-3"
              onClick={() => supabase.auth.signOut()}
              aria-label="Sign out"
              title="Sign out"
            >
              {/* Phones: just a door-and-arrow, so the menu fits beside the title */}
              <svg aria-hidden viewBox="0 0 24 24" className="size-6 sm:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10" />
              </svg>
              <span className="hidden sm:inline">Sign out</span>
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
