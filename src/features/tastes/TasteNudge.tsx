import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";
import { hasTastes, type TasteProfile } from "./match";

/*
 * "Tell Chef Moose what you like!": shown once to someone whose own taste profile is empty. Either button ends it
 * for good. That's remembered on their login (Supabase user metadata, which only they can change), not on the
 * phone, so it doesn't come back on another device and each person sharing a tablet gets their own.
 */
const DONE = "tastes_nudge_done";

export function TasteNudge({ me }: { me: Profile }) {
  const [show, setShow] = useState(false);
  const navigate = useNavigate();
  const onTastes = useLocation().pathname.startsWith("/tastes");

  useEffect(() => {
    if (me.role === "viewer" || onTastes) return setShow(false);
    let live = true;
    (async () => {
      const mine = await supabase
        .from("family_members")
        .select("id, taste_profiles(member_id, loves, dislikes, wont_eat, allergies, note)")
        .eq("profile_id", me.id)
        .maybeSingle();
      if (mine.error || !mine.data) return; // not on the family list: no profile of their own to fill in
      const tp = mine.data.taste_profiles as unknown as TasteProfile | TasteProfile[] | null;
      if (hasTastes(Array.isArray(tp) ? tp[0] : tp)) return;
      // Asked fresh: the saved sign-in on this device may not know about a tap on another one yet.
      const { data, error } = await supabase.auth.getUser();
      if (live && !error && data.user.id === me.id && !data.user.user_metadata?.[DONE]) setShow(true);
    })();
    return () => {
      live = false;
    };
  }, [me.id, me.role, onTastes]);

  if (!show) return null;

  function done(fill: boolean) {
    setShow(false);
    void supabase.auth.updateUser({ data: { [DONE]: true } }).then(({ error }) => {
      if (error) console.warn("Couldn't remember the tastes card:", error.message);
    });
    if (fill) navigate("/tastes?mine=1");
  }

  return (
    <section aria-labelledby="taste-nudge"
      className="pop-in fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-md rounded-2xl border-2 border-[#E3B04B] bg-[#FFF8E6] p-4 shadow-2xl print:hidden">
      <h2 id="taste-nudge" className="text-xl font-semibold sm:text-2xl">Tell Chef Moose what you like! <span aria-hidden>😋</span></h2>
      <p className="mt-1 text-lg leading-snug">Pick what you love and what you won't eat, and Chef Moose's ideas will suit you better.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" className="btn-primary h-14 flex-1 rounded-full px-3 text-lg whitespace-nowrap" onClick={() => done(true)}>Fill in my tastes</button>
        <button type="button" className="btn-ghost h-14 shrink-0 rounded-full px-5 text-lg" onClick={() => done(false)}>Later</button>
      </div>
    </section>
  );
}
