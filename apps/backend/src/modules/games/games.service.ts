import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';

// "Time pass" game rooms for guests waiting on their order. Two customers
// (same table on two phones, or two tables sharing a room code, e.g. through
// the lounge chat) play together live. Rooms live in memory: the app runs a
// single process, games are ephemeral, and a restart simply clears them.

type GameKind = 'ttt' | 'memory' | 'quiz';

interface Player {
  id: string;
  nick: string;
}

interface Room {
  code: string;
  game: GameKind;
  players: Player[];
  state: any;
  createdAt: number;
  updatedAt: number;
}

// Same idea as the lounge: obvious abuse words get starred out.
const BAD = ['fuck','shit','bitch','bastard','asshole','madarchod','behenchod','bhosdi','bhosdike','chutiya','chutiye','gandu','harami','randi','lund'];
const clean = (t: string) =>
  t.replace(/[a-zA-Zऀ-ॿ]+/g, (w) => (BAD.includes(w.toLowerCase()) ? '*'.repeat(w.length) : w));

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOM_IDLE_MS = 45 * 60 * 1000;

const TTT_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

const MEMORY_ICONS = ['🍕', '🍔', '🍟', '🌮', '🍣', '🍦', '🍩', '🍉'];

const QUIZ_BANK: { q: string; options: string[]; answer: number }[] = [
  { q: 'Which country invented pizza?', options: ['USA', 'Italy', 'France', 'Greece'], answer: 1 },
  { q: 'What is the main ingredient of guacamole?', options: ['Tomato', 'Avocado', 'Onion', 'Pepper'], answer: 1 },
  { q: 'Biryani is traditionally cooked with which rice?', options: ['Jasmine', 'Basmati', 'Arborio', 'Sushi rice'], answer: 1 },
  { q: 'Which spice gives turmeric its yellow colour?', options: ['Curcumin', 'Capsaicin', 'Saffron', 'Paprika'], answer: 0 },
  { q: 'Sushi comes from which country?', options: ['China', 'Korea', 'Japan', 'Thailand'], answer: 2 },
  { q: 'What makes food taste spicy hot?', options: ['Ginger', 'Capsaicin', 'Vinegar', 'Salt'], answer: 1 },
  { q: 'Paneer is a type of...?', options: ['Bread', 'Cheese', 'Lentil', 'Sweet'], answer: 1 },
  { q: 'Which of these is a fermented drink?', options: ['Lassi', 'Kombucha', 'Nimbu pani', 'Filter coffee'], answer: 1 },
];

const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

@Injectable()
export class GamesService {
  private readonly rooms = new Map<string, Room>();

  constructor(private readonly prisma: PrismaService) {}

  private async checkTable(qrToken: string, nick: string) {
    const table = await this.prisma.table.findFirst({ where: { qrToken } });
    if (!table) throw new NotFoundException('Table not found');
    const name = clean((nick ?? '').trim()).slice(0, 20);
    if (name.length < 2) throw new BadRequestException('Nickname needs at least 2 letters');
    return name;
  }

  private sweep() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      if (now - room.updatedAt > ROOM_IDLE_MS) this.rooms.delete(code);
    }
  }

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  private freshState(game: GameKind) {
    if (game === 'ttt') {
      return { board: Array(9).fill(''), turn: 0, winner: null as string | null, winLine: null as number[] | null };
    }
    if (game === 'memory') {
      return {
        deck: shuffle([...MEMORY_ICONS, ...MEMORY_ICONS]),
        up: [] as number[],
        hideAt: 0,
        matched: [] as number[],
        turn: 0,
        scores: [0, 0],
        finished: false,
      };
    }
    return {
      questions: shuffle(QUIZ_BANK).slice(0, 5),
      qi: 0,
      picks: {} as Record<string, number>,
      scores: [0, 0],
      revealUntil: 0,
      finished: false,
    };
  }

  async create(qrToken: string, nick: string, game: string) {
    this.sweep();
    const name = await this.checkTable(qrToken, nick);
    if (!['ttt', 'memory', 'quiz'].includes(game)) throw new BadRequestException('Unknown game');
    const player: Player = { id: randomUUID(), nick: name };
    const code = this.newCode();
    const room: Room = {
      code,
      game: game as GameKind,
      players: [player],
      state: this.freshState(game as GameKind),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.rooms.set(code, room);
    return { code, playerId: player.id, snapshot: this.snapshot(room, player.id) };
  }

  async join(qrToken: string, nick: string, code: string) {
    this.sweep();
    const name = await this.checkTable(qrToken, nick);
    const room = this.rooms.get((code ?? '').trim().toUpperCase());
    if (!room) throw new NotFoundException('No game room with that code');
    if (room.players.length >= 2) throw new ForbiddenException('Room is full');
    const player: Player = { id: randomUUID(), nick: name };
    room.players.push(player);
    room.updatedAt = Date.now();
    return { code: room.code, playerId: player.id, snapshot: this.snapshot(room, player.id) };
  }

  private requireRoom(code: string): Room {
    this.sweep();
    const room = this.rooms.get((code ?? '').trim().toUpperCase());
    if (!room) throw new NotFoundException('That game room has ended');
    return room;
  }

  private requirePlayer(room: Room, playerId: string): number {
    const idx = room.players.findIndex((p) => p.id === playerId);
    if (idx < 0) throw new ForbiddenException('You are not in this room');
    return idx;
  }

  poll(code: string, playerId: string) {
    const room = this.requireRoom(code);
    this.requirePlayer(room, playerId);
    this.advance(room);
    return this.snapshot(room, playerId);
  }

  leave(code: string, playerId: string) {
    const room = this.requireRoom(code);
    const idx = this.requirePlayer(room, playerId);
    room.players.splice(idx, 1);
    if (room.players.length === 0) {
      this.rooms.delete(room.code);
    } else {
      // The remaining player sees the game as abandoned.
      room.state.finished = true;
      (room.state as any).abandoned = true;
      room.updatedAt = Date.now();
    }
    return { ok: true };
  }

  rematch(code: string, playerId: string) {
    const room = this.requireRoom(code);
    this.requirePlayer(room, playerId);
    const s = room.state;
    const over = room.game === 'ttt' ? !!s.winner : !!s.finished;
    if (!over) throw new BadRequestException('Game is still running');
    room.state = this.freshState(room.game);
    room.updatedAt = Date.now();
    return this.snapshot(room, playerId);
  }

  move(code: string, playerId: string, move: any) {
    const room = this.requireRoom(code);
    const idx = this.requirePlayer(room, playerId);
    if (room.players.length < 2) throw new BadRequestException('Waiting for your opponent to join');
    this.advance(room);
    if (room.game === 'ttt') this.tttMove(room, idx, move);
    else if (room.game === 'memory') this.memoryMove(room, idx, move);
    else this.quizMove(room, idx, move);
    room.updatedAt = Date.now();
    return this.snapshot(room, playerId);
  }

  // --- Tic-tac-toe ---------------------------------------------------------

  private tttMove(room: Room, idx: number, move: any) {
    const s = room.state;
    if (s.winner) throw new BadRequestException('Game over — start a rematch');
    if (s.turn !== idx) throw new BadRequestException('Not your turn');
    const cell = Number(move?.cell);
    if (!Number.isInteger(cell) || cell < 0 || cell > 8 || s.board[cell]) {
      throw new BadRequestException('Pick an empty square');
    }
    s.board[cell] = idx === 0 ? 'X' : 'O';
    for (const line of TTT_LINES) {
      const [a, b, c] = line;
      if (s.board[a] && s.board[a] === s.board[b] && s.board[a] === s.board[c]) {
        s.winner = s.board[a];
        s.winLine = line;
        break;
      }
    }
    if (!s.winner && s.board.every(Boolean)) s.winner = 'draw';
    s.turn = 1 - s.turn;
  }

  // --- Memory --------------------------------------------------------------

  private memoryMove(room: Room, idx: number, move: any) {
    const s = room.state;
    if (s.finished) throw new BadRequestException('Game over — start a rematch');
    if (s.up.length === 2) throw new BadRequestException('Let the cards flip back first');
    if (s.turn !== idx) throw new BadRequestException('Not your turn');
    const card = Number(move?.card);
    if (!Number.isInteger(card) || card < 0 || card > 15) throw new BadRequestException('Pick a card');
    if (s.matched.includes(card) || s.up.includes(card)) throw new BadRequestException('Card already open');
    s.up.push(card);
    if (s.up.length === 2) {
      const [a, b] = s.up;
      if (s.deck[a] === s.deck[b]) {
        s.matched.push(a, b);
        s.scores[s.turn] += 1;
        s.up = [];
        if (s.matched.length === 16) s.finished = true;
        // A matched pair earns the same player another turn.
      } else {
        s.hideAt = Date.now() + 1500;
      }
    }
  }

  // --- Quiz ----------------------------------------------------------------

  private quizMove(room: Room, idx: number, move: any) {
    const s = room.state;
    if (s.finished) throw new BadRequestException('Game over — start a rematch');
    if (s.revealUntil) return; // reveal pause in progress
    const me = room.players[idx].id;
    if (s.picks[me] !== undefined) throw new BadRequestException('You already answered this one');
    const option = Number(move?.option);
    const q = s.questions[s.qi];
    if (!q || !Number.isInteger(option) || option < 0 || option >= q.options.length) {
      throw new BadRequestException('Pick an answer');
    }
    s.picks[me] = option;
    if (room.players.every((p) => s.picks[p.id] !== undefined)) {
      room.players.forEach((p, i) => {
        if (s.picks[p.id] === q.answer) s.scores[i] += 1;
      });
      s.revealUntil = Date.now() + 4000;
    }
  }

  /** Lazy time-based transitions, run on every poll/move. */
  private advance(room: Room) {
    const now = Date.now();
    const s = room.state;
    if (room.game === 'memory' && s.hideAt && now >= s.hideAt) {
      s.up = [];
      s.hideAt = 0;
      s.turn = 1 - s.turn;
    }
    if (room.game === 'quiz' && s.revealUntil && now >= s.revealUntil) {
      s.picks = {};
      s.revealUntil = 0;
      s.qi += 1;
      if (s.qi >= s.questions.length) s.finished = true;
    }
  }

  private snapshot(room: Room, playerId: string) {
    const you = room.players.findIndex((p) => p.id === playerId);
    const base = {
      code: room.code,
      game: room.game,
      players: room.players.map((p) => ({ nick: p.nick })),
      you,
      started: room.players.length >= 2,
    };
    const s = room.state;
    if (room.game === 'ttt') {
      return { ...base, state: s };
    }
    if (room.game === 'memory') {
      return {
        ...base,
        state: {
          up: s.up,
          matched: s.matched,
          cards: s.deck.map((icon: string, i: number) =>
            s.up.includes(i) || s.matched.includes(i) ? icon : null,
          ),
          turn: s.turn,
          scores: s.scores,
          finished: s.finished,
          abandoned: s.abandoned ?? false,
        },
      };
    }
    // quiz: hide the correct answer until the reveal pause.
    const q = s.questions[s.qi];
    const revealing = !!s.revealUntil || s.finished;
    return {
      ...base,
      state: {
        question: q ? { q: q.q, options: q.options } : null,
        answer: revealing && q ? q.answer : null,
        qi: s.qi,
        total: s.questions.length,
        yourPick: s.picks[playerId] ?? null,
        picksCount: Object.keys(s.picks).length,
        scores: s.scores,
        revealing,
        finished: s.finished,
        abandoned: s.abandoned ?? false,
      },
    };
  }
}
