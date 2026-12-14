import { storedTimeZone } from '../../common/time';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { resolveTaxLabel, type PublicDeliveryOrderDto } from '@nodedr-restaurant/types';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { assertMenuItemsAvailable } from '../menu/item-availability';
import { round2 } from '../orders/pricing';
import { DeliveryService } from '../delivery/delivery.service';
import { OrdersService } from '../orders/orders.service';
import { PublicMenuService } from './public-menu.service';

const MAX_ORDER_ATTEMPTS = 3;

/**
 * The public delivery storefront (customer page /d): the menu, a pincode
 * quote and one DELIVERY order at a time, with no account and no table.
 *
 * Same rules as the table-QR and kiosk flows: prices, tax and the delivery fee
 * are all recomputed by OrdersService from the live menu and the branch's
 * zones, nothing monetary from the phone is trusted, and the page can never
 * read an order back or touch staff data.
 *
 * The storefront belongs to the install's one active branch. A multi-branch
 * install would need a token per branch (the kiosk's kioskToken is the model).
 */
@Injectable()
export class PublicDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
    private readonly publicMenu: PublicMenuService,
    private readonly delivery: DeliveryService,
  ) {}

  private async resolveBranch() {
    const branch = await this.prisma.branch.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
      include: { restaurant: true },
    });
    if (!branch) throw new NotFoundException('This shop is not taking orders');
    return branch;
  }

  async getMenu() {
    const branch = await this.resolveBranch();
    const categories = await this.publicMenu.menuCategoriesForBranch(branch.id);
    const zones = await this.prisma.deliveryZone.count({
      where: { branchId: branch.id, isActive: true },
    });
    return {
      restaurantName: branch.restaurant.name,
      branchName: branch.name,
      address: branch.address ?? null,
      phone: branch.phone ?? null,
      logoUrl: branch.restaurant.logoUrl ?? null,
      currency: branch.restaurant.currency,
      timezone: storedTimeZone(branch.restaurant.timezone),
      taxMode: branch.taxMode,
      taxLabel: resolveTaxLabel(branch.taxRegime, branch.taxLabel),
      // Without zones the shop still takes delivery orders; the fee is simply
      // zero and no pincode is refused.
      delivery: { zonesConfigured: zones > 0 },
      categories: categories.filter((c) => c.items.length > 0),
    };
  }

  async quote(pincode: string) {
    const branch = await this.resolveBranch();
    const clean = (pincode ?? '').trim();
    if (!/^\d{6}$/.test(clean)) {
      throw new BadRequestException('Enter a valid 6-digit pincode');
    }
    return this.delivery.quote(branch.id, clean);
  }

  async createOrder(dto: PublicDeliveryOrderDto) {
    const branch = await this.resolveBranch();

    // A retry of a submit that already went through hands back the same order
    // instead of sending the kitchen a second one.
    if (dto.idempotencyKey) {
      const existing = await this.findByRequestId(branch.id, dto.idempotencyKey);
      if (existing) return this.present(existing, branch.restaurant.currency);
    }

    const zones = await this.prisma.deliveryZone.count({
      where: { branchId: branch.id, isActive: true },
    });
    // With zones configured a pincode outside all of them is refused up front:
    // such an order would sit unassigned for ever with no rider able to take it.
    let minOrderAmount = 0;
    if (zones > 0) {
      const quote = await this.delivery.quote(branch.id, dto.delivery.pincode);
      if (!quote.deliverable) {
        throw new BadRequestException(
          'We do not deliver to this pincode yet',
        );
      }
      minOrderAmount = quote.minOrderAmount;
    }

    await this.assertAvailable(branch.id, dto.items);
    const createdById = await this.resolveActor(branch.id);

    for (let attempt = 1; ; attempt++) {
      try {
        const order = await this.ordersService.createOrder(
          branch.id,
          createdById,
          {
            type: 'DELIVERY',
            guestName: dto.guestName,
            guestPhone: dto.guestPhone,
            notes: dto.note,
            delivery: {
              address: dto.delivery.address,
              pincode: dto.delivery.pincode,
              // The guest's own mobile is the number the rider calls.
              phone: dto.guestPhone,
              lat: dto.delivery.lat,
              lng: dto.delivery.lng,
              place: dto.delivery.place,
            },
            items: dto.items.map((i) => ({
              menuItemId: i.menuItemId,
              quantity: i.quantity,
              modifierIds: i.modifierIds,
              kitchenNote: i.kitchenNote,
              portion: i.portion,
            })),
          },
          {
            // ONLINE channel => website visibility and guest modifier limits
            // are enforced, exactly as on the table-QR page.
            channel: 'ONLINE',
            // A person always accepts an online order first; the kitchen only
            // sees a ticket once it is accepted.
            requireAcceptance: true,
            clientRequestId: dto.idempotencyKey,
            minOrderAmount: minOrderAmount > 0 ? minOrderAmount : undefined,
          },
        );
        return this.present(order, branch.restaurant.currency);
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const dup = dto.idempotencyKey
            ? await this.findByRequestId(branch.id, dto.idempotencyKey)
            : null;
          if (dup) return this.present(dup, branch.restaurant.currency);
          // Two orders racing for the same daily order number: try again.
          if (attempt < MAX_ORDER_ATTEMPTS) continue;
        }
        throw err;
      }
    }
  }

  private findByRequestId(branchId: string, clientRequestId: string) {
    return this.prisma.order.findFirst({
      where: { branchId, clientRequestId },
      include: { items: true },
    });
  }

  /** Items switched off (or removed) since the page loaded its menu. */
  private async assertAvailable(
    branchId: string,
    items: PublicDeliveryOrderDto['items'],
  ) {
    const ids = [...new Set(items.map((i) => i.menuItemId))];
    const found = await this.prisma.menuItem.findMany({
      where: { id: { in: ids }, branchId },
      select: {
        id: true,
        isActive: true,
        pausedUntil: true,
        category: { select: { isActive: true } },
      },
    });
    assertMenuItemsAvailable(ids, found);
  }

  // Order.createdById is a required FK and a guest has no staff login:
  // attribute to the first staff member linked to the branch, exactly as the
  // table-QR and kiosk flows do.
  private async resolveActor(branchId: string) {
    const link = await this.prisma.userBranch.findFirst({
      where: { branchId },
      orderBy: { userId: 'asc' },
    });
    if (!link) {
      throw new NotFoundException(
        'This branch has no staff to receive the order',
      );
    }
    return link.userId;
  }

  // Only what the confirmation screen needs: no ids, no staff, no payments.
  private present(
    order: {
      orderNumber: string;
      createdAt: Date;
      subtotal: Prisma.Decimal;
      taxAmount: Prisma.Decimal;
      deliveryFee: Prisma.Decimal | null;
      totalAmount: Prisma.Decimal;
      deliveryEtaAt: Date | null;
      items: {
        nameSnapshot: string;
        quantity: number;
        lineTotal: Prisma.Decimal;
      }[];
    },
    currency: string,
  ) {
    return {
      orderNumber: order.orderNumber,
      createdAt: order.createdAt,
      currency,
      items: order.items.map((i) => ({
        name: i.nameSnapshot,
        quantity: i.quantity,
        lineTotal: i.lineTotal.toString(),
      })),
      subtotal: order.subtotal.toString(),
      taxAmount: order.taxAmount.toString(),
      deliveryFee: (order.deliveryFee ?? new Prisma.Decimal(0)).toString(),
      // The delivery fee is added to the bill at checkout (computeBill), so the
      // order row's own totalAmount leaves it out. The customer has to be
      // quoted what the rider will actually collect, so add it here.
      totalAmount: round2(
        Number(order.totalAmount) + Number(order.deliveryFee ?? 0),
      ).toFixed(2),
      etaMinutes: order.deliveryEtaAt
        ? Math.max(
            1,
            Math.round((order.deliveryEtaAt.getTime() - Date.now()) / 60_000),
          )
        : null,
      // Cash on delivery: the storefront itself never takes money.
      paid: false,
    };
  }
}
