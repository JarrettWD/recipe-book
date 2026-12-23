import { useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { canEdit, useAuth } from "../../lib/auth";
import { Requests } from "./Requests";
import { requestNights } from "./week";
import { WishList } from "./WishList";

/*
 * The Requests page (Owner and Editors): everything the family asked for that's still waiting. Opened by the
 * welcome screen's "Requests" button and by a request's notification. "Plan it" offers the next 14 days.
 */
export function Component() {
  const { profile } = useAuth();
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  if (!canEdit(profile)) return <Navigate to={profile?.role === "kid" ? "/plan" : "/book"} replace />;

  const say = (msg: string) => {
    setToast(msg);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 5000);
  };
  return (
    <div className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-6 sm:py-6">
      <Link to="/plan" className="tap -ml-1 inline-flex items-center px-1 font-semibold text-accent">‹ This week</Link>
      <h2 className="mt-1 font-display text-3xl font-semibold sm:text-4xl">🙋 Requests</h2>
      <Requests me={profile!} page days={requestNights()} say={say} />
      <WishList />
      {toast && (
        <div role="status" className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-md rounded-xl bg-ink px-4 py-3 text-paper shadow-lg">{toast}</div>
      )}
    </div>
  );
}
