import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

// Same idea as old Neha Food Point: obvious abuse words get starred out.
const BAD = ['fuck','shit','bitch','bastard','asshole','madarchod','behenchod','bhosdi','bhosdike','chutiya','chutiye','gandu','harami','randi','lund','gaand','mc','bc','bkl','mkc'];
const clean = (t: string) =>
  t.replace(/[a-zA-Zऀ-ॿ]+/g, (w) => (BAD.includes(w.toLowerCase()) ? '*'.repeat(w.length) : w));

@Injectable()
export class LoungeService {
  constructor(private readonly prisma: PrismaService) {}

  async join(qrToken: string, nick: string) {
    const table = await this.prisma.table.findFirst({
      where: { qrToken },
      include: { floor: { include: { branch: true } } },
    });
    if (!table) throw new NotFoundException('Table not found');
    const branch = table.floor.branch;
    if (!branch.loungeEnabled) throw new ForbiddenException('Lounge is off right now');
    const name = clean((nick ?? '').trim()).slice(0, 20);
    if (name.length < 2) throw new BadRequestException('Nickname needs at least 2 letters');
    const tableLabel = table.name ?? `Table ${table.number}`;
    // One session per table is enough: the same table rejoining reuses it.
    const existing = await this.prisma.loungeSession.findFirst({ where: { tableId: table.id } });
    const session = existing
      ? await this.prisma.loungeSession.update({ where: { id: existing.id }, data: { nick: name } })
      : await this.prisma.loungeSession.create({
          data: { branchId: branch.id, tableId: table.id, tableLabel, nick: name },
        });
    return { sessionId: session.id, nick: session.nick, tableLabel: session.tableLabel };
  }

  async feed(sessionId: string) {
    const s = await this.requireSession(sessionId);
    const branch = await this.prisma.branch.findUnique({ where: { id: s.branchId } });
    if (!branch?.loungeEnabled) throw new ForbiddenException('Lounge is off right now');
    const muted = new Set(
      (await this.prisma.loungeSession.findMany({ where: { branchId: s.branchId, muted: true } })).map((x) => x.tableId),
    );
    const [messages, tables] = await Promise.all([
      this.prisma.loungeMessage.findMany({
        where: { branchId: s.branchId, tableId: { notIn: [...muted] } },
        orderBy: { createdAt: 'desc' },
        take: 80,
      }),
      this.prisma.loungeSession.findMany({ where: { branchId: s.branchId, muted: false } }),
    ]);
    return {
      messages: messages.reverse().map((m) => ({
        id: m.id, tableLabel: m.tableLabel, nick: m.nick, text: m.text, at: m.createdAt, mine: m.tableId === s.tableId,
      })),
      tables: tables.map((x) => ({ tableLabel: x.tableLabel, nick: x.nick })),
    };
  }

  async postMessage(sessionId: string, text: string) {
    const s = await this.requireSession(sessionId);
    if (s.muted) throw new ForbiddenException('Your table was muted by the owner');
    const branch = await this.prisma.branch.findUnique({ where: { id: s.branchId } });
    if (!branch?.loungeEnabled) throw new ForbiddenException('Lounge is off right now');
    const body = clean((text ?? '').trim()).slice(0, 240);
    if (!body) throw new BadRequestException('Message is empty');
    // Same-table spam guard: at most one message every 1.5s.
    const last = await this.prisma.loungeMessage.findFirst({
      where: { tableId: s.tableId },
      orderBy: { createdAt: 'desc' },
    });
    if (last && Date.now() - last.createdAt.getTime() < 1500) throw new BadRequestException('Slow down a little');
    await this.prisma.loungeMessage.create({
      data: { branchId: s.branchId, tableId: s.tableId, tableLabel: s.tableLabel, nick: s.nick, text: body },
    });
    return { ok: true };
  }

  async leave(sessionId: string) {
    await this.prisma.loungeSession.deleteMany({ where: { id: sessionId } });
    return { ok: true };
  }

  // ---- staff side ----

  async state(branchId: string) {
    const branch = await this.prisma.branch.findUnique({ where: { id: branchId } });
    const [sessions, messages] = await Promise.all([
      this.prisma.loungeSession.findMany({ where: { branchId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.loungeMessage.findMany({ where: { branchId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    return {
      enabled: branch?.loungeEnabled ?? false,
      sessions: sessions.map((x) => ({ id: x.id, tableLabel: x.tableLabel, nick: x.nick, muted: x.muted, at: x.createdAt })),
      messages: messages.reverse().map((m) => ({ id: m.id, tableLabel: m.tableLabel, nick: m.nick, text: m.text, at: m.createdAt })),
    };
  }

  async setEnabled(branchId: string, enabled: boolean) {
    await this.prisma.branch.update({ where: { id: branchId }, data: { loungeEnabled: enabled } });
    return { enabled };
  }

  async setMuted(sessionId: string, muted: boolean) {
    await this.requireSession(sessionId);
    await this.prisma.loungeSession.update({ where: { id: sessionId }, data: { muted } });
    return { muted };
  }

  private async requireSession(sessionId: string) {
    const s = await this.prisma.loungeSession.findUnique({ where: { id: sessionId } });
    if (!s) throw new NotFoundException('Lounge session not found - join again from your table');
    return s;
  }
}
