import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export interface StockPurchaseInput {
  ingredientId: string;
  quantity: number;
  rate: number;
  /** Left out = quantity x rate. */
  totalAmount?: number;
  /** YYYY-MM-DD; left out = today. */
  spentOn?: string;
  supplier?: string | null;
  /** Tax rate on the bill, in percent. Left out = no tax. */
  gstRate?: number;
  /** The bill photo as a data URI, from the upload endpoint. */
  billUrl?: string | null;
  /** Lot / batch printed on the packet, for lot-wise expiry. */
  lotNumber?: string | null;
  /** When this lot goes off, YYYY-MM-DD. Left out = the item's own expiry date. */
  lotExpiry?: string | null;
}

/**
 * Money spent on stock. One row per purchase line: what was bought, how much,
 * at what rate, when, and from whom. Recording a purchase adds the quantity to
 * the item's stock, and removing the record takes it back out.
 */
@Injectable()
export class StockPurchasesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(branchId: string) {
    const rows = await this.prisma.stockPurchase.findMany({
      where: { branchId },
      orderBy: [{ spentOn: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    const items = rows.map((r) => ({
      id: r.id,
      ingredientId: r.ingredientId,
      itemName: r.itemName,
      quantity: r.quantity.toString(),
      unit: r.unit,
      rate: r.rate.toString(),
      totalAmount: r.totalAmount.toString(),
      gstRate: r.gstRate != null ? r.gstRate.toString() : null,
      gstAmount: r.gstAmount.toString(),
      hasBill: Boolean(r.billUrl),
      spentOn: r.spentOn.toISOString().slice(0, 10),
      supplier: r.supplier,
      createdAt: r.createdAt.toISOString(),
    }));
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const total = (keep: (day: string) => boolean) =>
      items
        .filter((i) => keep(i.spentOn))
        .reduce((sum, i) => sum + Number(i.totalAmount), 0)
        .toFixed(2);
    const tax = (keep: (day: string) => boolean) =>
      items
        .filter((i) => keep(i.spentOn))
        .reduce((sum, i) => sum + Number(i.gstAmount), 0)
        .toFixed(2);
    return {
      items,
      totals: {
        today: total((d) => d === today),
        month: total((d) => d.startsWith(month)),
        all: total(() => true),
        taxMonth: tax((d) => d.startsWith(month)),
      },
    };
  }

  async create(branchId: string, userId: string, dto: StockPurchaseInput) {
    const quantity = Number(dto.quantity);
    const rate = Number(dto.rate);
    if (!dto.ingredientId) throw new BadRequestException('Pick the stock item this purchase bought');
    if (!(quantity > 0)) throw new BadRequestException('Quantity must be more than zero');
    if (!(rate >= 0)) throw new BadRequestException('Rate cannot be negative');
    const item = await this.prisma.ingredient.findFirst({
      where: { id: dto.ingredientId, branchId },
      select: { id: true, name: true, unit: true },
    });
    if (!item) throw new NotFoundException('Stock item not found');
    const spentOn = dto.spentOn ? new Date(`${dto.spentOn}T00:00:00.000Z`) : new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
    if (Number.isNaN(spentOn.getTime())) throw new BadRequestException('That date is not a real day');
    const base = Math.round(quantity * rate * 100) / 100;
    const gstRate = dto.gstRate != null && Number(dto.gstRate) >= 0 ? Number(dto.gstRate) : 0;
    if (gstRate > 100) throw new BadRequestException('Tax rate cannot be more than 100%');
    const gstAmount = Math.round(base * gstRate) / 100;
    // A typed total wins; otherwise the bill is the base plus its tax.
    const totalAmount = dto.totalAmount != null ? Number(dto.totalAmount) : Math.round((base + gstAmount) * 100) / 100;

    return this.prisma.$transaction(async (tx) => {
      const row = await tx.stockPurchase.create({
        data: {
          branchId,
          ingredientId: item.id,
          itemName: item.name,
          quantity,
          unit: item.unit,
          rate,
          totalAmount,
          gstRate,
          gstAmount,
          billUrl: dto.billUrl ?? null,
          spentOn,
          supplier: dto.supplier?.trim() || null,
          createdById: userId,
        },
      });
      // The purchase is what puts the stock on the shelf.
      await tx.ingredient.update({ where: { id: item.id }, data: { currentStock: { increment: quantity } } });
      // ...and it is also one delivery, so it becomes a stock batch with its own
      // expiry date. The batch key makes a retried save impossible to double-count.
      const lotExpiry = dto.lotExpiry ? new Date(`${dto.lotExpiry}T00:00:00.000Z`) : null;
      await tx.stockBatch.create({
        data: {
          branchId,
          ingredientId: item.id,
          batchNumber: dto.lotNumber?.trim() || `PUR-${row.id.slice(-6).toUpperCase()}`,
          idempotencyKey: `purchase:${row.id}`,
          quantityReceived: quantity,
          quantityRemaining: quantity,
          unitCost: rate,
          expiryDate: lotExpiry && !Number.isNaN(lotExpiry.getTime()) ? lotExpiry : null,
          receivedAt: spentOn,
        },
      });
      return row;
    });
  }

  /** The bill photo for one purchase, fetched only when someone opens it. */
  async getBill(branchId: string, id: string) {
    const row = await this.prisma.stockPurchase.findFirst({
      where: { id, branchId },
      select: { billUrl: true },
    });
    if (!row) throw new NotFoundException('Purchase not found');
    if (!row.billUrl) throw new NotFoundException('No bill on this purchase');
    return { url: row.billUrl };
  }

  async remove(branchId: string, id: string) {
    const row = await this.prisma.stockPurchase.findFirst({ where: { id, branchId } });
    if (!row) throw new NotFoundException('Purchase not found');
    return this.prisma.$transaction(async (tx) => {
      if (row.ingredientId) {
        const item = await tx.ingredient.findFirst({ where: { id: row.ingredientId, branchId }, select: { id: true } });
        if (item) {
          await tx.ingredient.update({ where: { id: item.id }, data: { currentStock: { decrement: row.quantity } } });
        }
      }
      await tx.stockBatch.deleteMany({ where: { idempotencyKey: `purchase:${row.id}` } });
      await tx.stockPurchase.delete({ where: { id: row.id } });
      return { ok: true };
    });
  }
}
