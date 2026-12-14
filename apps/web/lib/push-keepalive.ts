"use client";

// Background order alerts have to stay on by themselves.
//
// The owner asked for notifications that never quietly switch off, so this is
// the one place that keeps a device subscribed:
//  - it runs on every dashboard load and whenever the tab comes back to the
//    front, and checks both halves of the promise: the browser still holds a
//    push subscription AND the server still knows that endpoint (a cleared
//    site, a new browser profile, a fresh login or a server-side cleanup would
//    otherwise leave the device silently unsubscribed);
//  - a missing browser subscription is re-created without asking, because the
//    permission was already granted;
//  - it never prompts on its own. A browser that never said yes is reported as
//    "off" so the page can show a clear button instead of failing silently.

import { api } from "@/lib/api";
import {
  currentSubscription,
  pushSupported,
  subscribeToPush,
  subscriptionPayload,
} from "@/lib/web-push";

export type AlertState = "checking" | "on" | "off" | "blocked" | "unsupported" | "no-key";

interface Config {
  enabled: boolean;
  publicKey: string;
}

let state: AlertState = "checking";
const listeners = new Set<() => void>();

function set(next: AlertState) {
  if (state === next) return;
  state = next;
  listeners.forEach((fn) => fn());
}

export function alertState(): AlertState {
  return state;
}

export function subscribeAlertState(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function config(): Promise<Config | null> {
  try {
    return await api.get<Config>("/push/web/config");
  } catch {
    return null;
  }
}

async function save(payload: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  await api.post("/push/web/subscribe", payload);
}

/**
 * Makes sure this device is subscribed. Safe to call on every page load and on
 * every focus: it does no prompting and no visible work when everything is
 * already in place.
 */
export async function ensurePushOn(): Promise<AlertState> {
  if (!pushSupported()) {
    set("unsupported");
    return state;
  }
  if (Notification.permission === "denied") {
    set("blocked");
    return state;
  }
  if (Notification.permission === "default") {
    set("off");
    return state;
  }
  const cfg = await config();
  if (!cfg || !cfg.enabled || !cfg.publicKey) {
    set("no-key");
    return state;
  }
  try {
    const existing = await currentSubscription();
    if (existing) {
      const payload = subscriptionPayload(existing);
      if (payload) {
        // Re-saving is deliberate: it repairs a server-side row that went
        // missing while the browser kept its subscription.
        await save(payload);
        set("on");
        return state;
      }
    }
    // Permission is granted but the browser has no subscription (site data
    // cleared, browser updated, subscription expired): build a new one.
    await save(await subscribeToPush(cfg.publicKey));
    set("on");
  } catch {
    set("off");
  }
  return state;
}

/** Called by the visible button: this is the only path that may ask permission. */
export async function enableAlerts(): Promise<AlertState> {
  if (!pushSupported()) {
    set("unsupported");
    return state;
  }
  const cfg = await config();
  if (!cfg || !cfg.enabled || !cfg.publicKey) {
    set("no-key");
    return state;
  }
  try {
    await save(await subscribeToPush(cfg.publicKey));
    set("on");
  } catch {
    // A dismissed prompt is not a block: only a real "denied" leaves the device
    // unable to ask again, and only then is the red banner honest.
    set(Notification.permission === "denied" ? "blocked" : "off");
  }
  return state;
}
