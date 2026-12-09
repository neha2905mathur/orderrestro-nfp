"use client";

import { useEffect, useRef, useState } from "react";
import { Gamepad2, MessagesSquare } from "lucide-react";
import { useI18n } from "@/lib/i18n/context";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoungeCard } from "@/components/order/lounge-card";

// "Time pass" on the congratulations screen: the chat room (Table Lounge) and
// live two-player games. A guest starts a room and reads its 4-letter code to
// a friend (same table on another phone, or another table through the lounge
// chat); the friend joins with that code. Rooms live on the server, so both
// phones stay in sync by polling.

type GameKind = "ttt" | "memory" | "quiz";

interface Snapshot {
  code: string;
  game: GameKind;
  players: { nick: string }[];
  you: number;
  started: boolean;
  state: any;
}

interface RoomSession {
  code: string;
  playerId: string;
}

const roomKey = (qrToken: string, game: GameKind) => `game-room:${qrToken}:${game}`;
const nickKey = (qrToken: string) => `game-nick:${qrToken}`;

function useStoredRoom(qrToken: string, game: GameKind) {
  const [session, setSession] = useState<RoomSession | null>(null);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(roomKey(qrToken, game));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage only exists after hydration
      if (raw) setSession(JSON.parse(raw));
    } catch { /* storage blocked */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrToken, game]);
  const save = (s: RoomSession | null) => {
    setSession(s);
    try {
      if (s) sessionStorage.setItem(roomKey(qrToken, game), JSON.stringify(s));
      else sessionStorage.removeItem(roomKey(qrToken, game));
    } catch { /* storage blocked */ }
  };
  return [session, save] as const;
}

function GameRoom({ qrToken, game }: { qrToken: string; game: GameKind }) {
  const { t } = useI18n();
  const [session, saveSession] = useStoredRoom(qrToken, game);
  const [nick, setNick] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const snapRef = useRef<Snapshot | null>(null);
  snapRef.current = snap;

  useEffect(() => {
    try {
      const n = sessionStorage.getItem(nickKey(qrToken)) ?? sessionStorage.getItem(`qr-guest-name:${qrToken}`);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- storage only exists after hydration
      if (n) setNick(n);
    } catch { /* storage blocked */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrToken]);

  // Poll the room while we are in one.
  useEffect(() => {
    if (!session) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const s = await api.get<Snapshot>(`/public/games/rooms/${session.code}?playerId=${encodeURIComponent(session.playerId)}`);
        if (!alive) return;
        setSnap(s);
        setError(null);
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
          // Room ended (idle sweep or restart): drop the stored session.
          saveSession(null);
          setSnap(null);
          return;
        }
        setError(t("Connection hiccup — retrying…"));
      }
      if (alive) timer = setTimeout(tick, 2000);
    };
    void tick();
    return () => { alive = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.code, session?.playerId]);

  const start = async () => {
    setBusy(true); setError(null);
    try {
      try { sessionStorage.setItem(nickKey(qrToken), nick.trim()); } catch { /* storage blocked */ }
      const r = await api.post<RoomSession & { snapshot: Snapshot }>("/public/games/rooms", { qrToken, nick: nick.trim(), game });
      saveSession({ code: r.code, playerId: r.playerId });
      setSnap(r.snapshot);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("Could not start the game"));
    } finally { setBusy(false); }
  };

  const join = async () => {
    setBusy(true); setError(null);
    try {
      try { sessionStorage.setItem(nickKey(qrToken), nick.trim()); } catch { /* storage blocked */ }
      const r = await api.post<RoomSession & { snapshot: Snapshot }>("/public/games/rooms/join", { qrToken, nick: nick.trim(), code: joinCode.trim().toUpperCase() });
      saveSession({ code: r.code, playerId: r.playerId });
      setSnap(r.snapshot);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("Could not join that game"));
    } finally { setBusy(false); }
  };

  const act = async (path: string, body: Record<string, unknown>) => {
    if (!session) return;
    try {
      const s = await api.post<Snapshot>(`/public/games/rooms/${session.code}/${path}`, { playerId: session.playerId, ...body });
      if (path !== "leave") setSnap(s);
      return s;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) { saveSession(null); setSnap(null); }
      else setError(e instanceof ApiError ? e.message : t("Move failed"));
    }
  };

  const leave = async () => {
    await act("leave", {});
    saveSession(null);
    setSnap(null);
  };

  // ---- lobby -------------------------------------------------------------
  if (!session || !snap) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {t("Play live with a friend — one of you starts a game and shares the 4-letter code, the other joins with it.")}
        </p>
        <Input
          value={nick}
          onChange={(e) => setNick(e.target.value)}
          placeholder={t("Your nickname")}
          maxLength={20}
          aria-label={t("Your nickname")}
        />
        <Button type="button" className="h-11" disabled={busy || nick.trim().length < 2} onClick={() => void start()}>
          {t("Start a new game")}
        </Button>
        <div className="flex gap-2">
          <Input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase().slice(0, 4))}
            placeholder={t("Code")}
            aria-label={t("Room code")}
            className="w-24 uppercase"
            maxLength={4}
          />
          <Button type="button" variant="outline" className="h-11 flex-1" disabled={busy || nick.trim().length < 2 || joinCode.trim().length !== 4} onClick={() => void join()}>
            {t("Join with code")}
          </Button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    );
  }

  // ---- in a room -----------------------------------------------------------
  const opponent = snap.players[1 - snap.you];
  const header = (
    <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">
        {snap.started
          ? t("{you} vs {opponent}", { you: t("You"), opponent: opponent?.nick ?? "?" })
          : t("Waiting for a friend to join")}
      </span>
      <span className="flex items-center gap-2">
        <span className="rounded-md bg-muted px-2 py-0.5 font-mono font-semibold tracking-widest text-foreground">{snap.code}</span>
        <button type="button" className="underline" onClick={() => void leave()}>{t("Leave")}</button>
      </span>
    </div>
  );

  if (!snap.started) {
    return (
      <div className="flex flex-col gap-2">
        {header}
        <p className="text-sm text-muted-foreground">
          {t("Tell your friend the code {code} — they tap the same game and choose \"Join with code\".", { code: snap.code })}
        </p>
      </div>
    );
  }

  const finished = game === "ttt" ? !!snap.state.winner : !!snap.state.finished;
  const footer = (
    <div className="mt-3 flex items-center gap-2">
      {finished && !snap.state.abandoned && (
        <Button type="button" size="sm" variant="outline" onClick={() => void act("rematch", {})}>{t("Rematch")}</Button>
      )}
      {snap.state.abandoned && <p className="text-sm text-muted-foreground">{t("Your friend left the game.")}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );

  if (game === "ttt") {
    const st = snap.state;
    const myMark = snap.you === 0 ? "X" : "O";
    const myTurn = st.turn === snap.you && !st.winner;
    return (
      <div>
        {header}
        <div className="flex flex-col items-center gap-3">
          <div className="grid grid-cols-3 gap-1.5">
            {st.board.map((v: string, i: number) => (
              <button
                key={i}
                type="button"
                disabled={!myTurn || !!v}
                onClick={() => void act("move", { move: { cell: i } })}
                className={`flex h-14 w-14 items-center justify-center rounded-lg border text-2xl font-bold ${st.winLine?.includes(i) ? "border-success bg-success/10" : "border-border bg-background"} text-foreground disabled:opacity-80`}
              >
                {v}
              </button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {st.winner === "draw"
              ? t("Draw!")
              : st.winner
                ? (st.winner === myMark ? t("You win! 🎉") : t("{opponent} wins!", { opponent: opponent?.nick ?? t("Friend") }))
                : myTurn
                  ? t("Your turn — you are {mark}", { mark: myMark })
                  : t("{opponent} to move…", { opponent: opponent?.nick ?? t("Friend") })}
          </p>
        </div>
        {footer}
      </div>
    );
  }

  if (game === "memory") {
    const st = snap.state;
    const myTurn = st.turn === snap.you && !st.finished;
    const myScore = st.scores[snap.you] ?? 0;
    const theirScore = st.scores[1 - snap.you] ?? 0;
    return (
      <div>
        {header}
        <div className="flex flex-col items-center gap-3">
          <p className="text-sm font-medium text-foreground">{t("You {mine} — {theirs} {opponent}", { mine: myScore, theirs: theirScore, opponent: opponent?.nick ?? t("Friend") })}</p>
          <div className="grid grid-cols-4 gap-1.5">
            {st.cards.map((icon: string | null, i: number) => (
              <button
                key={i}
                type="button"
                disabled={!myTurn || icon !== null}
                onClick={() => void act("move", { move: { card: i } })}
                className={`flex h-12 w-12 items-center justify-center rounded-lg border text-2xl ${icon !== null ? "border-primary bg-primary/10" : "border-border bg-muted"} disabled:opacity-90`}
              >
                {icon ?? "?"}
              </button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {st.finished
              ? (myScore === theirScore ? t("Draw!") : myScore > theirScore ? t("You win! 🎉") : t("{opponent} wins!", { opponent: opponent?.nick ?? t("Friend") }))
              : myTurn
                ? t("Your turn — flip two cards")
                : t("{opponent} is flipping…", { opponent: opponent?.nick ?? t("Friend") })}
          </p>
        </div>
        {footer}
      </div>
    );
  }

  // quiz
  const st = snap.state;
  if (st.finished) {
    const myScore = st.scores[snap.you] ?? 0;
    const theirScore = st.scores[1 - snap.you] ?? 0;
    return (
      <div>
        {header}
        <div className="flex flex-col items-center gap-2">
          <p className="text-base font-medium text-foreground">
            {myScore === theirScore ? t("Draw! {mine} — {theirs}", { mine: myScore, theirs: theirScore })
              : myScore > theirScore ? t("You win {mine} — {theirs}! 🎉", { mine: myScore, theirs: theirScore })
              : t("{opponent} wins {theirs} — {mine}!", { opponent: opponent?.nick ?? t("Friend"), mine: myScore, theirs: theirScore })}
          </p>
        </div>
        {footer}
      </div>
    );
  }
  return (
    <div>
      {header}
      <div className="flex w-full flex-col gap-2">
        <p className="text-xs text-muted-foreground">
          {t("Question {n} of {total}", { n: st.qi + 1, total: st.total })} · {t("You {mine} — {theirs} {opponent}", { mine: st.scores[snap.you] ?? 0, theirs: st.scores[1 - snap.you] ?? 0, opponent: opponent?.nick ?? t("Friend") })}
        </p>
        {st.question && <p className="text-sm font-medium text-foreground">{st.question.q}</p>}
        {st.question?.options.map((o: string, i: number) => {
          const revealed = st.revealing;
          const isAnswer = revealed && st.answer === i;
          const isMine = st.yourPick === i;
          return (
            <button
              key={o}
              type="button"
              disabled={st.yourPick !== null || revealed}
              onClick={() => void act("move", { move: { option: i } })}
              className={`rounded-lg border px-3 py-2 text-left text-sm ${
                isAnswer
                  ? "border-success bg-success/10 text-foreground"
                  : isMine
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border bg-background text-foreground"
              }`}
            >
              {o}
            </button>
          );
        })}
        <p className="text-sm text-muted-foreground">
          {st.revealing
            ? t("Next question coming…")
            : st.yourPick !== null
              ? t("Waiting for {opponent} to answer…", { opponent: opponent?.nick ?? t("Friend") })
              : t("Both answer — a point for every correct answer!")}
        </p>
      </div>
      {footer}
    </div>
  );
}

export function TimePassCard({ qrToken }: { qrToken: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"chat" | GameKind>("chat");

  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between">
        <span className="flex items-center gap-2 text-base font-semibold text-foreground">
          <Gamepad2 className="h-5 w-5 text-primary" />
          {t("Time pass")}
        </span>
        <span className="text-xs text-muted-foreground">{open ? t("Hide") : t("Chat & games while you wait")}</span>
      </button>
      {open && (
        <div className="mt-3">
          <div className="mb-3 flex flex-wrap gap-1.5">
            {([
              ["chat", "Chat room"],
              ["ttt", "Tic-tac-toe"],
              ["memory", "Memory"],
              ["quiz", "Food quiz"],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`flex items-center gap-1 rounded-full border px-3 py-1 text-xs ${tab === key ? "border-primary bg-primary/10 font-medium text-foreground" : "border-border text-muted-foreground"}`}
              >
                {key === "chat" && <MessagesSquare className="h-3 w-3" />}
                {t(label)}
              </button>
            ))}
          </div>
          {tab === "chat" && <LoungeCard qrToken={qrToken} />}
          {tab !== "chat" && <GameRoom key={tab} qrToken={qrToken} game={tab} />}
        </div>
      )}
    </div>
  );
}
