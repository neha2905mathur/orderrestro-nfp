"use client";

import { useState } from "react";
import { Gamepad2, MessagesSquare } from "lucide-react";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { LoungeCard } from "@/components/order/lounge-card";

// "Time pass" on the congratulations screen: the chat room (Table Lounge) and
// a small game room of free, offline, in-browser games to keep guests busy
// while they wait for their order.

const TTT_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

function tttWinner(b: string[]): string | null {
  for (const [a, c, d] of TTT_LINES) {
    if (b[a] && b[a] === b[c] && b[a] === b[d]) return b[a];
  }
  return b.every(Boolean) ? "draw" : null;
}

function TicTacToe() {
  const { t } = useI18n();
  const [board, setBoard] = useState<string[]>(Array(9).fill(""));
  const winner = tttWinner(board);

  const play = (i: number) => {
    if (board[i] || winner) return;
    const next = [...board];
    next[i] = "X";
    // Simple computer opponent: win if it can, block if it must, else random.
    if (!tttWinner(next)) {
      const empties = next.map((v, j) => (v ? -1 : j)).filter((j) => j >= 0);
      let move = -1;
      for (const j of empties) {
        const tryB = [...next]; tryB[j] = "O";
        if (tttWinner(tryB) === "O") { move = j; break; }
      }
      if (move < 0) {
        for (const j of empties) {
          const tryB = [...next]; tryB[j] = "X";
          if (tttWinner(tryB) === "X") { move = j; break; }
        }
      }
      if (move < 0) move = empties[Math.floor(Math.random() * empties.length)];
      next[move] = "O";
    }
    setBoard(next);
  };

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="grid grid-cols-3 gap-1.5">
        {board.map((v, i) => (
          <button
            key={i}
            type="button"
            onClick={() => play(i)}
            className="flex h-14 w-14 items-center justify-center rounded-lg border border-border bg-background text-2xl font-bold text-foreground"
          >
            {v}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        {winner === "draw" ? t("Draw!") : winner ? t("{who} wins!", { who: winner }) : t("You are X. Tap a square.")}
      </p>
      <Button size="sm" variant="outline" onClick={() => setBoard(Array(9).fill(""))}>{t("Play again")}</Button>
    </div>
  );
}

const MEMORY_ICONS = ["🍕", "🍔", "🍜", "🍦", "☕", "🥟", "🍩", "🌮"];

function MemoryGame() {
  const { t } = useI18n();
  const fresh = () =>
    [...MEMORY_ICONS, ...MEMORY_ICONS]
      .map((icon) => ({ icon, id: Math.random() }))
      .sort((a, b) => a.id - b.id)
      .map((c, i) => ({ ...c, key: i }));
  const [cards, setCards] = useState(fresh);
  const [open, setOpen] = useState<number[]>([]);
  const [matched, setMatched] = useState<Set<string>>(new Set());
  const [moves, setMoves] = useState(0);

  const flip = (i: number) => {
    if (open.length === 2 || open.includes(i) || matched.has(cards[i].icon)) return;
    const next = [...open, i];
    setOpen(next);
    if (next.length === 2) {
      setMoves((m) => m + 1);
      if (cards[next[0]].icon === cards[next[1]].icon) {
        setMatched((prev) => new Set(prev).add(cards[next[0]].icon));
        setOpen([]);
      } else {
        setTimeout(() => setOpen([]), 700);
      }
    }
  };

  const done = matched.size === MEMORY_ICONS.length;

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="grid grid-cols-4 gap-1.5">
        {cards.map((c, i) => {
          const show = open.includes(i) || matched.has(c.icon);
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => flip(i)}
              className={`flex h-12 w-12 items-center justify-center rounded-lg border text-2xl ${show ? "border-primary bg-primary/10" : "border-border bg-muted"}`}
            >
              {show ? c.icon : "?"}
            </button>
          );
        })}
      </div>
      <p className="text-sm text-muted-foreground">
        {done ? t("All pairs found in {moves} moves!", { moves }) : t("Match the pairs. Moves: {moves}", { moves })}
      </p>
      <Button size="sm" variant="outline" onClick={() => { setCards(fresh()); setOpen([]); setMatched(new Set()); setMoves(0); }}>
        {t("Shuffle and play again")}
      </Button>
    </div>
  );
}

const QUIZ: { q: string; options: string[]; answer: number }[] = [
  { q: "Which spice makes chai 'masala chai'?", options: ["Garam masala mix", "Only sugar", "Salt", "Vinegar"], answer: 0 },
  { q: "Momos originally come from which region?", options: ["Kerala", "Tibet / Nepal", "Punjab", "Goa"], answer: 1 },
  { q: "Which of these is usually brewed?", options: ["Coffee", "Bread", "Rice", "Paneer"], answer: 0 },
  { q: "What is 'kullad' made of?", options: ["Glass", "Steel", "Clay", "Paper"], answer: 2 },
  { q: "Which pasta shape is a tube?", options: ["Spaghetti", "Penne", "Lasagna", "Fusilli"], answer: 1 },
];

function QuizGame() {
  const { t } = useI18n();
  const [idx, setIdx] = useState(0);
  const [score, setScore] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const done = idx >= QUIZ.length;

  const pick = (i: number) => {
    if (picked !== null) return;
    setPicked(i);
    if (i === QUIZ[idx].answer) setScore((s) => s + 1);
    setTimeout(() => { setIdx((n) => n + 1); setPicked(null); }, 800);
  };

  if (done) {
    return (
      <div className="flex flex-col items-center gap-3">
        <p className="text-base font-medium text-foreground">{t("Score: {score}/{total}", { score, total: QUIZ.length })}</p>
        <Button size="sm" variant="outline" onClick={() => { setIdx(0); setScore(0); setPicked(null); }}>{t("Play again")}</Button>
      </div>
    );
  }

  const q = QUIZ[idx];
  return (
    <div className="flex w-full flex-col gap-2">
      <p className="text-sm font-medium text-foreground">{idx + 1}. {q.q}</p>
      {q.options.map((o, i) => (
        <button
          key={o}
          type="button"
          onClick={() => pick(i)}
          className={`rounded-lg border px-3 py-2 text-left text-sm ${
            picked === null
              ? "border-border bg-background text-foreground"
              : i === q.answer
                ? "border-success bg-success/10 text-foreground"
                : picked === i
                  ? "border-destructive bg-destructive/10 text-foreground"
                  : "border-border bg-background text-muted-foreground"
          }`}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

export function TimePassCard({ qrToken }: { qrToken: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"chat" | "ttt" | "memory" | "quiz">("chat");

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
          {tab === "ttt" && <TicTacToe />}
          {tab === "memory" && <MemoryGame />}
          {tab === "quiz" && <QuizGame />}
        </div>
      )}
    </div>
  );
}
