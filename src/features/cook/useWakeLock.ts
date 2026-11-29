import { useEffect, useState } from "react";

export type WakeLockStatus = "on" | "off" | "unsupported" | "needs-https";

/** Keeps the screen awake while the component is mounted. Re-acquires the lock when the tab becomes visible again. */
export function useWakeLock(): WakeLockStatus {
  const [status, setStatus] = useState<WakeLockStatus>("off");

  useEffect(() => {
    if (!window.isSecureContext) {
      setStatus("needs-https");
      return;
    }
    if (!("wakeLock" in navigator)) {
      setStatus("unsupported");
      return;
    }
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;

    async function acquire() {
      try {
        lock = await navigator.wakeLock.request("screen");
        if (cancelled) {
          void lock.release();
          return;
        }
        setStatus("on");
        lock.addEventListener("release", () => !cancelled && setStatus("off"));
      } catch {
        setStatus("off");
      }
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
    };

    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release();
    };
  }, []);

  return status;
}
