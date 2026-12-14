"use client";

import { useEffect, useRef } from "react";
import type { ManagedOrder } from "./use-orders";

// Kitchen voice for the Orders screen: the phone reads a new order out loud so
// the owner does not have to keep staring at the screen. Uses the browser's own
// speech engine (hi-IN where the phone has one) - no server, no cost.
//
// It is ON by default and remembered per device, because the owner asked for
// alerts that never switch themselves off. A pending order is repeated every
// REPEAT_MS until it is accepted (up to REPEATS times), so a busy counter does
// not miss one, and stops the moment it leaves the pending list.
const KEY = "orders-voice";
const REPEAT_MS = 20_000;
const REPEATS = 4;

export function ordersVoiceSaved(): boolean {
  try {
    return localStorage.getItem(KEY) !== "0"; // default: on
  } catch {
    return true;
  }
}

export function ordersVoiceSave(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* storage blocked: the voice stays on for this page */
  }
}

function speak(text: string) {
  try {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "hi-IN";
    u.rate = 0.95;
    u.volume = 1;
    speechSynthesis.speak(u);
  } catch {
    /* no speech engine on this browser */
  }
}

/** "Naya order, order number 0004, ₹150, 1 Crispy Momos, table 3, cash." */
export function ordersVoiceLine(order: ManagedOrder): string {
  const short = order.orderNumber.split("-").pop() ?? order.orderNumber;
  const where = order.table
    ? `table ${order.table.name ?? order.table.number}`
    : order.type === "TAKEAWAY"
      ? "takeaway"
      : order.type === "DELIVERY"
        ? "delivery"
        : "counter";
  const items = order.items
    .map((i) => `${i.quantity} ${i.nameSnapshot}`)
    .join(", ");
  const amount = `₹${Math.round(Number(order.totalAmount))}`;
  const pay = order.payIntent === "ONLINE" ? "online payment" : "cash";
  return `Naya order, order number ${short}, ${where}. ${items}. ${amount}, ${pay}`;
}

export function useOrdersVoice(orders: ManagedOrder[] | undefined, enabled: boolean) {
  const timers = useRef<Map<string, { id: number; spoken: number }>>(new Map());
  // Orders that were already on screen when this page opened are not news:
  // they are marked known up front so a reload does not read the whole counter
  // out loud. Only an order that arrives while the screen is open is spoken.
  const knownRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const seen = timers.current;
    if (!enabled) {
      seen.forEach((t) => window.clearInterval(t.id));
      seen.clear();
      return;
    }
    if (!orders) return;
    if (knownRef.current === null) {
      knownRef.current = new Set(orders.map((o) => o.id));
      return;
    }
    const live = new Set(orders.map((o) => o.id));

    // An order that was accepted, cancelled or paid stops speaking.
    for (const [id, t] of seen) {
      if (!live.has(id)) {
        window.clearInterval(t.id);
        seen.delete(id);
      }
    }

    for (const order of orders) {
      if (knownRef.current.has(order.id)) continue;
      knownRef.current.add(order.id);
      if (seen.has(order.id)) continue;
      const line = ordersVoiceLine(order);
      speak(line);
      const state = { id: 0, spoken: 1 };
      state.id = window.setInterval(() => {
        const entry = seen.get(order.id);
        if (!entry) return;
        entry.spoken += 1;
        if (entry.spoken > REPEATS) {
          window.clearInterval(entry.id);
          seen.delete(order.id);
          return;
        }
        speak(line);
      }, REPEAT_MS);
      seen.set(order.id, state);
    }
  }, [orders, enabled]);

  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearInterval(t.id));
      timers.current.clear();
    },
    [],
  );
}
