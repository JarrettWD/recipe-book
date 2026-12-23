import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { canEdit, isOwner, isViewer, useAuth } from "../lib/auth";
import { signOut } from "../lib/signOut";
import { keepPhoneSaved } from "../features/cook/push";
import { SignIn } from "../features/auth/SignIn";
import { NotLinked } from "../features/auth/NotLinked";
import { ChangePassword } from "../features/auth/ChangePassword";
import { WheelIcon } from "./WheelIcon";
import { ContentsIcon } from "./ContentsIcon";
import { SearchButton } from "../features/search/Search";
import { Kitchen, openingMs } from "../features/kitchen/Kitchen";
import { forgetKitchen, kitchenDue, markVisit, savedKitchen } from "../features/kitchen/visit";
import { TasteNudge } from "../features/tastes/TasteNudge";

/** The app, with the welcome screen in front of it when it's first opened (features/kitchen). */
export function AppShell() {
  const { loading, session, profile } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // Before the book answers, the person saved on this device is greeted straight away.
  const [saved] = useState(() => savedKitchen()?.who ?? null);
  const who = profile ? (profile.must_change_password ? null : profile) : loading && (!session || session.user.id === saved?.id) ? saved : null;
  const id = who?.id;
  const [state, setState] = useState<{ for: string; show: "open" | "opening" | "closed" } | null>(null);
  const show = !id ? "closed" : state?.for === id ? state.show : kitchenDue(id, pathname) ? "open" : "closed";
  useEffect(() => {
    if (!id) return;
    // Decided once per person and visit.
    setState((cur) => (cur?.for === id ? cur : { for: id, show }));
    markVisit(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  // Signed out: the next person to sign in starts at the beginning, with their own hello. (Not for someone who
  // opened a link while signed out: they still get that page.)
  const wasIn = useRef(false);
  useEffect(() => {
    if (session) wasIn.current = true;
    if (loading || session) return;
    forgetKitchen();
    setState(null);
    if (wasIn.current) void navigate("/book", { replace: true });
    wasIn.current = false;
  }, [loading, session, navigate]);
  // The phone's Back button, with the kitchen opened from the menu: close it.
  useEffect(() => {
    const back = () => setState((cur) => cur && { ...cur, show: "closed" });
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  const set = (next: "open" | "opening" | "closed") => id && setState({ for: id, show: next });
  // Off to another page: the kitchen stays until that page is the current one. (Closing any sooner shows the page
  // underneath, and the app's start page would jump in with its own "go to the book".)
  const [goingTo, setGoingTo] = useState<string | null>(null);
  useEffect(() => {
    if (goingTo !== pathname) return;
    setGoingTo(null);
    if (coverNext.current) openCover();
    else setState((cur) => cur && { ...cur, show: "closed" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goingTo, pathname]);
  /** Open the cover (as "Open the book" does) once that page is the current one */
  const coverNext = useRef(false);
  function go(to: string) {
    coverNext.current = false;
    setGoingTo(to.split("?")[0]);
    void navigate(to);
  }
  function openContents() {
    coverNext.current = true;
    setGoingTo("/book/contents");
    void navigate("/book/contents", { replace: pathname === "/" });
  }
  async function openBook() {
    if (!/^\/book(\/|$)/.test(pathname)) await navigate("/book", { replace: pathname === "/" });
    openCover();
  }
  function openCover() {
    const ms = openingMs();
    if (!ms || !profile) return set("closed");
    set("opening");
    window.setTimeout(() => setState((cur) => (cur?.show === "opening" ? { ...cur, show: "closed" } : cur)), ms);
  }

  return (
    <>
      {show !== "open" && <Shell onKitchen={() => set("open")} />}
      {who && show !== "closed" && (
        <Kitchen key={who.id} who={who} me={profile} opening={show === "opening"} onOpenBook={() => void openBook()} onOpenContents={openContents} go={go} />
      )}
    </>
  );
}

function Shell({ onKitchen }: { onKitchen: () => void }) {
  const { loading, session, profile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const onContents = location.pathname === "/book/contents";
  // `jump` turns the open book to that page.
  const openContents = () => void navigate("/book/contents", { state: { jump: Date.now() } });
  const inCookMode = location.pathname.startsWith("/cook/");
  // Signed in (again) on a phone that allows notifications: its reminders and timer alerts are theirs now.
  const myId = profile?.id;
  useEffect(() => {
    if (myId) void keepPhoneSaved();
  }, [myId]);

  if (loading) {
    return <div className="grid min-h-dvh place-items-center text-ink-soft">Opening the book…</div>;
  }
  if (!session) return <SignIn />;
  if (!profile) return <NotLinked email={session.user.email ?? ""} />;
  // Signed in with a temporary password: choose your own first.
  if (profile.must_change_password) return <ChangePassword />;
  if (inCookMode) return <Outlet />;
  // Phones: the kitchen and Sign out go in "More", with Tastes and People for owners and editors (they have the most).
  const owner = isOwner(profile);
  const more = canEdit(profile);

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
    <div className="flex h-svh flex-col short:h-auto short:min-h-svh print:block print:h-auto">
      <header data-sheet-below className="z-30 shrink-0 border-b border-rule bg-paper pt-[env(safe-area-inset-top)] print:hidden">
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-1.5">
          <h1 className="mr-auto min-w-0 font-display text-lg font-semibold text-accent xl:text-2xl">
            <span className="sr-only sm:hidden">Family Recipe Book</span>
            {/* Back to the welcome screen. Phones: it's in "More", so the menu fits. Tablets: a small cookbook mark. */}
            <button type="button" onClick={onKitchen} title="Chef Moose's Kitchen" aria-label="Family Recipe Book: back to Chef Moose's Kitchen"
              className="tap hidden max-w-full items-center rounded-lg hover:bg-paper-deep max-lg:justify-center sm:inline-flex">
            <svg aria-hidden viewBox="0 0 24 24" className="size-7 lg:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5v-15Z" />
              <path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7.5h6M9 10.5h4" />
            </svg>
            <span className="hidden truncate lg:inline">Family Recipe Book</span>
            </button>
          </h1>
          <nav className="flex items-center gap-0.5 sm:gap-1">
            <SearchButton />
            <NavLink to="/book" className={(s) => tab({ isActive: s.isActive && !onContents })}>Book</NavLink>
            <button type="button" onClick={openContents} aria-label="Contents" title="Contents: every recipe in the book" aria-current={onContents ? "page" : undefined}
              className={`${tab({ isActive: onContents })} max-sm:hidden`}>
              <ContentsIcon className="size-6 xl:hidden" />
              <span className="hidden xl:inline">Contents</span>
            </button>
            <NavLink to="/spin" className={spinTab} aria-label="Spin for dinner">
              <WheelIcon className="size-5" />

              <span className="ml-1.5 hidden whitespace-nowrap md:inline">Spin for dinner</span>
            </NavLink>
            {!isViewer(profile) && (
              // The plan and its shopping list share one menu item.
              <NavLink to="/plan" className={() => tab({ isActive: /^\/(plan|list|requests)\b/.test(location.pathname) })} aria-label="This week" title="This week: meal plan and shopping list">
                <svg aria-hidden viewBox="0 0 24 24" className="size-6 md:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
                  <path d="M3.5 9.5h17M8 3v4M16 3v4M7.5 13h2M11 13h2M14.5 13h2M7.5 16.5h2M11 16.5h2" />
                </svg>
                <span className="hidden whitespace-nowrap md:inline">This week</span>
              </NavLink>
            )}
            <NavLink to="/passport" className={tab} aria-label="Passport" title="Our cooking passports">
              {/* Phones and tablets: a little passport booklet with a globe */}
              <svg aria-hidden viewBox="0 0 24 24" className="size-6 lg:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                <rect x="5" y="3" width="14" height="18" rx="2" />
                <circle cx="12" cy="10.5" r="3.6" />
                <path d="M8.4 10.5h7.2M12 6.9c1.4 1.9 1.4 5.3 0 7.2M12 6.9c-1.4 1.9-1.4 5.3 0 7.2M9 17.5h6" />
              </svg>
              <span className="hidden lg:inline">Passport</span>
            </NavLink>
            {!isViewer(profile) && (
              <NavLink to="/tastes" className={(s) => `${tab(s)} ${more ? "max-sm:hidden" : ""}`} aria-label="Tastes" title="Our tastes: what everyone likes">
                {/* Phones and tablets: a yummy face */}
                <svg aria-hidden viewBox="0 0 24 24" className="size-6 lg:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M7.5 9.8c.5-.9 1.9-.9 2.4 0M14.1 9.8c.5-.9 1.9-.9 2.4 0M7 13.5c1 2 2.8 3 5 3s4-1 5-3M12.5 16.5v1.6a1.9 1.9 0 0 0 3.8 0v-3" />
                </svg>
                <span className="hidden lg:inline">Tastes</span>
              </NavLink>
            )}
            {canEdit(profile) && (
              <NavLink to="/import" className={tab} aria-label="Import" title="Import a recipe">
                {/* Phones and tablets: a page with a plus, so everything fits */}
                <svg aria-hidden viewBox="0 0 24 24" className="size-6 lg:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
                  <path d="M14 3v5h5M12 11v6M9 14h6" />
                </svg>
                <span className="hidden lg:inline">Import</span>
              </NavLink>
            )}
            {owner && (
              <NavLink to="/people" className={(s) => `${tab(s)} max-sm:hidden`} aria-label="People" title="People: logins and roles">
                {/* Phones and tablets: two heads, so the title still fits */}
                <svg aria-hidden viewBox="0 0 24 24" className="size-6 lg:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="9" cy="8" r="3.2" />
                  <path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5M15.5 5.2a3 3 0 0 1 0 5.6M17.5 14.8c1.8.6 3 2.2 3.4 4.7" />
                </svg>
                <span className="hidden lg:inline">People</span>
              </NavLink>
            )}
            <button
              type="button"
              className="tap grid place-items-center rounded-lg px-2 whitespace-nowrap text-ink-soft hover:bg-paper-deep max-sm:hidden sm:px-3"
              onClick={() => void signOut()}
              aria-label="Sign out"
              title="Sign out"
            >
              {/* Phones and tablets: just a door-and-arrow, so the menu fits beside the title */}
              <svg aria-hidden viewBox="0 0 24 24" className="size-6 xl:hidden" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10" />
              </svg>
              <span className="hidden xl:inline">Sign out</span>
            </button>
            <MoreMenu owner={owner} tastes={more} onContents={openContents} onKitchen={onKitchen} />
          </nav>
        </div>
      </header>
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto short:flex-none short:overflow-visible print:block print:overflow-visible">
        <Outlet />
      </main>
      <TasteNudge key={profile.id} me={profile} />
    </div>
  );
}

/** Phones: "More" holds Contents, Chef Moose's Kitchen, Tastes (owner, editor), People (owner) and Sign out, as big rows. */
function MoreMenu({ owner, tastes, onContents, onKitchen }: { owner: boolean; tastes: boolean; onContents: () => void; onKitchen: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const onPeople = location.pathname.startsWith("/people");
  const onTastes = tastes && location.pathname.startsWith("/tastes");
  const row = "tap flex min-h-14 w-full items-center gap-3 px-4 text-left text-lg font-semibold hover:bg-paper-deep";
  return (
    <div ref={box} className="relative sm:hidden">
      <button type="button" aria-label="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={`tap grid place-items-center rounded-lg px-2 ${onPeople || onTastes || open ? "bg-accent text-paper" : "text-ink hover:bg-paper-deep"}`}>
        <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="currentColor">
          <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
        </svg>
      </button>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-40 mt-1 w-72 overflow-hidden rounded-2xl border border-rule bg-paper py-1 shadow-xl">
          <button type="button" role="menuitem" className={`${row} ${location.pathname === "/book/contents" ? "text-accent" : "text-ink"}`} onClick={() => { setOpen(false); onContents(); }}>
            <ContentsIcon className="size-6 shrink-0" /> Contents
          </button>
          <button type="button" role="menuitem" className={`${row} text-ink`} onClick={() => { setOpen(false); onKitchen(); }}>
            <span aria-hidden className="text-xl">🫎</span> Chef Moose's Kitchen
          </button>
          {tastes && (
            <NavLink to="/tastes" role="menuitem" className={`${row} ${onTastes ? "text-accent" : "text-ink"}`}>
              <span aria-hidden className="text-xl">😋</span> Tastes
            </NavLink>
          )}
          {owner && (
            <NavLink to="/people" role="menuitem" className={`${row} ${onPeople ? "text-accent" : "text-ink"}`}>
              <span aria-hidden className="text-xl">👥</span> People
            </NavLink>
          )}
          <button type="button" role="menuitem" className={`${row} text-ink-soft`} onClick={() => void signOut()}>
            <span aria-hidden className="text-xl">🚪</span> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
