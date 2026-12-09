"use client";

import { useEffect, useRef, useState } from "react";
import { MessageCircle, Send } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface LoungeMsg {
  id: string;
  tableLabel: string;
  nick: string;
  text: string;
  at: string;
  mine: boolean;
}

interface Feed {
  messages: LoungeMsg[];
  tables: { tableLabel: string; nick: string }[];
}

// Social Lounge: guests at different tables chat. Joining needs this table's
// QR token, so only people actually sitting in the restaurant can take part.
// Polls gently; session lives in sessionStorage so a refresh keeps it.
export function LoungeCard({ qrToken }: { qrToken: string }) {
  const { t } = useI18n();
  const storageKey = `lounge:${qrToken}`;
  const [session, setSession] = useState<{ sessionId: string; nick: string } | null>(null);
  const [nick, setNick] = useState("");
  const [text, setText] = useState("");
  const [feed, setFeed] = useState<Feed>({ messages: [], tables: [] });
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) setSession(JSON.parse(raw));
    } catch { /* fresh session */ }
  }, [storageKey]);

  useEffect(() => {
    if (!session || !open) return;
    let stop = false;
    const load = async () => {
      try {
        const f = await api.get<Feed>(`/public/lounge/feed?sessionId=${encodeURIComponent(session.sessionId)}`);
        if (!stop) { setFeed(f); setError(null); }
      } catch (e) {
        if (!stop) setError(e instanceof ApiError ? e.message : t("Lounge is unavailable right now"));
      }
    };
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => { stop = true; clearInterval(id); };
  }, [session, open, t]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [feed.messages.length]);

  const join = async () => {
    setBusy(true);
    try {
      const s = await api.post<{ sessionId: string; nick: string }>("/public/lounge/join", { qrToken, nick: nick.trim() });
      try { sessionStorage.setItem(storageKey, JSON.stringify(s)); } catch { /* fine */ }
      setSession(s);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("Could not join the lounge"));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!session || !text.trim()) return;
    setBusy(true);
    try {
      await api.post("/public/lounge/messages", { sessionId: session.sessionId, text: text.trim() });
      setText("");
      const f = await api.get<Feed>(`/public/lounge/feed?sessionId=${encodeURIComponent(session.sessionId)}`);
      setFeed(f);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("Message not sent"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mx-auto max-w-lg px-5 pb-6">
      <div className="rounded-2xl border border-border bg-card">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="flex min-h-12 w-full items-center justify-between px-4 py-3 text-left"
          aria-expanded={open}
        >
          <span className="flex items-center gap-2 font-medium">
            <MessageCircle className="h-5 w-5 text-primary" aria-hidden />
            {t("Table Lounge")}
          </span>
          <span className="text-xs text-muted-foreground">
            {feed.tables.length > 0 ? `${feed.tables.length} ${t("tables chatting")}` : t("Chat with other tables")}
          </span>
        </button>

        {open && (
          <div className="border-t border-border px-4 py-3">
            {!session ? (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">{t("Pick a nickname and say hi to the room.")}</p>
                <div className="flex gap-2">
                  <Input
                    value={nick}
                    onChange={(e) => setNick(e.target.value)}
                    placeholder={t("Your nickname")}
                    maxLength={20}
                    className="min-h-11"
                  />
                  <Button onClick={join} disabled={busy || nick.trim().length < 2} className="min-h-11">
                    {t("Join")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="max-h-64 space-y-2 overflow-y-auto" aria-live="polite">
                  {feed.messages.length === 0 && (
                    <p className="py-4 text-center text-sm text-muted-foreground">{t("No messages yet - start the conversation!")}</p>
                  )}
                  {feed.messages.map((m) => (
                    <div key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${m.mine ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>
                        {!m.mine && <p className="text-xs font-medium opacity-70">{m.nick} · {m.tableLabel}</p>}
                        <p className="break-words">{m.text}</p>
                      </div>
                    </div>
                  ))}
                  <div ref={bottomRef} />
                </div>
                <div className="flex gap-2">
                  <Input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && send()}
                    placeholder={t("Type a message")}
                    maxLength={240}
                    className="min-h-11"
                  />
                  <Button size="icon" onClick={send} disabled={busy || !text.trim()} className="min-h-11 min-w-11" aria-label={t("Send")}>
                    <Send className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
            {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
