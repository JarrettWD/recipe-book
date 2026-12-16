import { supabase } from "./supabase";
import { forgetPhone } from "../features/cook/push";
import { forgetKitchen } from "../features/kitchen/visit";

let leaving = false;

/** Signs out this device only (other phones and tablets stay signed in), and stops its notifications. */
export async function signOut(): Promise<void> {
  if (leaving) return;
  leaving = true;
  forgetKitchen();
  try {
    await forgetPhone().catch((e) => console.warn("Couldn't forget this phone:", e));
    await supabase.auth.signOut({ scope: "local" });
  } finally {
    leaving = false;
  }
}
