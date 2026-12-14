"use client";

import { useEffect } from "react";
import { ensurePushOn } from "@/lib/push-keepalive";

// Mounted once in the dashboard shell. Keeps the device subscribed to order
// alerts for as long as the staff is signed in: on load, when the tab comes
// back to the front, and every few minutes while it is open. It never asks for
// permission on its own - see lib/push-keepalive.ts.
const RECHECK_MS = 5 * 60_000;
const MIN_GAP_MS = 20_000;

export function PushKeeper() {
  useEffect(() => {
    let last = 0;
    const run = () => {
      const now = Date.now();
      if (now - last < MIN_GAP_MS) return; // focus and visibility often fire together
      last = now;
      void ensurePushOn();
    };
    run();
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void ensurePushOn();
    }, RECHECK_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.clearInterval(timer);
    };
  }, []);
  return null;
}
