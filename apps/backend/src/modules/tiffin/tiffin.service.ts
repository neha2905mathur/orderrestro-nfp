import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

function localDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

@Injectable()
export class TiffinService {
  constructor(private readonly prisma: PrismaService) {}

  /** Today's tick joins each subscription so the board renders in one call. */
  list(branchId: string, date = localDate()) {
    return this.prisma.tiffinSubscription.findMany({
      where: { branchId },
      include: { ticks: { where: { date } } },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
  }

  create(branchId: string, body: { name?: string; phone?: string; mealRate?: number; mealsPerDay?: number }) {
    const name = (body.name ?? '').trim();
    if (!name) throw new BadRequestException('Name is required');
    const mealRate = Number(body.mealRate ?? 0);
    if (!Number.isFinite(mealRate) || mealRate <= 0) throw new BadRequestException('Meal rate must be positive');
    return this.prisma.tiffinSubscription.create({
      data: {
        branchId,
        name,
        phone: (body.phone ?? '').trim() || null,
        mealRate,
        mealsPerDay: Math.min(Math.max(Math.floor(body.mealsPerDay ?? 1), 1), 10),
      },
    });
  }

  async update(id: string, body: Partial<{ name: string; phone: string; mealRate: number; mealsPerDay: number; active: boolean }>) {
    await this.find(id);
    const data: Record<string, unknown> = {};
    if (body.name !== undefined) {
      if (!body.name.trim()) throw new BadRequestException('Name is required');
      data.name = body.name.trim();
    }
    if (body.phone !== undefined) data.phone = body.phone.trim() || null;
    if (body.mealRate !== undefined) {
      const r = Number(body.mealRate);
      if (!Number.isFinite(r) || r <= 0) throw new BadRequestException('Meal rate must be positive');
      data.mealRate = r;
    }
    if (body.mealsPerDay !== undefined) data.mealsPerDay = Math.min(Math.max(Math.floor(body.mealsPerDay), 1), 10);
    if (body.active !== undefined) data.active = body.active;
    return this.prisma.tiffinSubscription.update({ where: { id }, data });
  }

  /** Set today's (or a given day's) meal count; 0 clears the day. */
  async tick(id: string, body: { date?: string; meals?: number }) {
    const sub = await this.find(id);
    const date = body.date ?? localDate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('date must be YYYY-MM-DD');
    const meals = Math.max(Math.floor(body.meals ?? sub.mealsPerDay), 0);
    if (meals === 0) {
      await this.prisma.tiffinTick.deleteMany({ where: { subscriptionId: id, date } });
      return { date, meals: 0 };
    }
    const tick = await this.prisma.tiffinTick.upsert({
      where: { subscriptionId_date: { subscriptionId: id, date } },
      create: { subscriptionId: id, date, meals },
      update: { meals },
    });
    return { date, meals: tick.meals };
  }

  /** Month-end bill: every tick in YYYY-MM, meals x rate. */
  async bill(id: string, month?: string) {
    const sub = await this.find(id);
    const m = month && /^\d{4}-\d{2}$/.test(month) ? month : localDate().slice(0, 7);
    const ticks = await this.prisma.tiffinTick.findMany({
      where: { subscriptionId: id, date: { startsWith: m } },
      orderBy: { date: 'asc' },
    });
    const meals = ticks.reduce((sum, t) => sum + t.meals, 0);
    const rate = Number(sub.mealRate);
    return {
      month: m,
      name: sub.name,
      mealRate: rate,
      days: ticks.length,
      meals,
      total: Math.round(meals * rate * 100) / 100,
      ticks: ticks.map((t) => ({ date: t.date, meals: t.meals })),
    };
  }

  private async find(id: string) {
    const sub = await this.prisma.tiffinSubscription.findUnique({ where: { id } });
    if (!sub) throw new NotFoundException('Tiffin subscription not found');
    return sub;
  }
}
