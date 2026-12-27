"use client";

// The kitchen display must never go blind quietly. When the session ends every
// poll starts failing, and a quiet redirect to /login leaves a cook staring at
// a board that shows nothing new for the rest of the shift. This flag lets the
// screen say so out loud instead, with one button that leads to sign-in.
let lost = false;
const listeners = new Set<() => void>();

export function markSessionLost(): void {
  if (lost) return;
  lost = true;
  for (const listener of listeners) listener();
}

export function isSessionLost(): boolean {
  return lost;
}

export function subscribeSessionLost(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
