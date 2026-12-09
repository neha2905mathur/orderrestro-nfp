"use client";

import { useEffect, useRef } from "react";
import type { KotTicket } from "./use-kds";

// Kitchen voice (Neha Food Point style): one cook, one Android phone. When a
// new ticket lands, the phone SPEAKS it - "Naya order, table 3, order number
// 0008. 2 momos, 1 chowmin. Payment cash." - so the cook does not have to keep
// looking at the screen. Uses
// the browser's own speech engine (hi-IN voice where the phone has one); no
// server, no cost. Same unlock rules as sound: browsers only speak after the
// page has been touched, which the KDS sound-on button already covers.
const KEY = "kds-voice";

export function kdsVoiceSaved(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function kdsVoiceSave(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* storage blocked */
  }
}

function speak(text: string) {
  try {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "hi-IN";
    u.rate = 0.95;
    speechSynthesis.speak(u);
  } catch {
    /* no speech engine */
  }
}

function summary(ticket: KotTicket): string {
  const where = ticket.order.table
    ? `table ${ticket.order.table.name ?? ticket.order.table.number}`
    : `order ${ticket.order.orderNumber}`;
  const items = ticket.items
    .map((i) => `${i.orderItem.quantity} ${i.orderItem.nameSnapshot}`)
    .join(", ");
  // Order number + payment mode, spoken in Hindi so the cook hears it without
  // looking: "Naya order, table 3, order number 0008. 2 momos. Payment cash."
  const short = ticket.order.orderNumber.split("-").pop() ?? ticket.order.orderNumber;
  const pay = ticket.order.payIntent === "ONLINE" ? "online" : "cash, counter par";
  return `Naya order, ${where}, order number ${short}. ${items}. Payment ${pay}`;
}

export function useKdsVoice(tickets: KotTicket[] | undefined, enabled: boolean) {
  const knownRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!tickets) return;
    // Existing tickets are "known" the first time we see them, so turning
    // voice on does not read out the whole board.
    const fresh = tickets.filter((t) => t.status === "NEW" && !knownRef.current.has(t.id));
    for (const t of tickets) knownRef.current.add(t.id);
    if (!enabled || fresh.length === 0) return;
    speak(fresh.map(summary).join(". "));
  }, [tickets, enabled]);
}
