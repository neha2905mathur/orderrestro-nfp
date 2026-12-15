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
import { GatewayPaymentsService } from '../../payment-gateways/gateway-payments.service';
import { PaymentGatewaysService } from '../../payment-gateways/payment-gateways.service';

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
    private readonly gateways: PaymentGatewaysService,
    private readonly gatewayPayments: GatewayPaymentsService,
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
      // Paying on the phone only when a gateway is switched on.
      payments: {
        cash: true,
        online: !!(await this.gateways.active(branch.restaurantId)),
      },
      categories: categories.filter((c) => c.items.length > 0),
    };
  }

  /**
   * What the guest pays to get this order delivered. A pincode inside one of
   * the shop's zones gets that zone's fee, minimum and ETA. No pincode, or one
   * outside every zone (a Chandausi address typed by hand), is still taken:
   * the shop's own default zone rate applies and `manual` tells the page to
   * say so. A pincode never blocks an order.
   */
  async quote(pincode?: string) {
    const branch = await this.resolveBranch();
    const clean = (pincode ?? '').trim();
    if (clean && !/^\d{6}$/.test(clean)) {
      throw new BadRequestException('Enter a valid 6-digit pincode');
    }
    const zones = await this.prisma.deliveryZone.count({
      where: { branchId: branch.id, isActive: true },
    });
    if (zones === 0) {
      // No zones defined: delivery is free and no pincode is checked.
      return {
        deliverable: true as const,
        manual: true,
        zoneName: null as string | null,
        fee: 0,
        minOrderAmount: 0,
        etaMinutes: null as number | null,
      };
    }
    if (clean) {
      const quoted = await this.delivery.quote(branch.id, clean);
      if (quoted.deliverable) return { ...quoted, manual: false };
    }
    const fallback = await this.prisma.deliveryZone.findFirst({
      where: { branchId: branch.id, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      deliverable: true as const,
      manual: true,
      zoneName: fallback?.name ?? null,
      fee: Number(fallback?.fee ?? 0),
      minOrderAmount: Number(fallback?.minOrderAmount ?? 0),
      etaMinutes: fallback?.etaMinutes ?? null,
    };
  }

  async createOrder(dto: PublicDeliveryOrderDto) {
    const branch = await this.resolveBranch();

    // A retry of a submit that already went through hands back the same order
    // instead of sending the kitchen a second one.
    if (dto.idempotencyKey) {
      const existing = await this.findByRequestId(branch.id, dto.idempotencyKey);
      if (existing) return this.present(existing, branch.restaurant.currency);
    }

    // The pincode never blocks an order: inside a zone it decides the fee, the
    // minimum and the ETA; outside one (or left blank) the shop's default rate
    // applies and the address is what the rider follows.
    const quote = await this.quote(dto.delivery.pincode);
    const minOrderAmount = Number(quote.minOrderAmount ?? 0);

    const payment = dto.payment ?? 'CASH';
    if (
      payment === 'ONLINE' &&
      !(await this.gateways.active(branch.restaurantId))
    ) {
      throw new BadRequestException('Online payment is not available right now');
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
            // ONLINE only records how the guest means to pay; the money is
            // asked for after the shop accepts (see payOnline).
            payIntent: payment,
            // An online order waits for its money: accepting it does not send
            // a ticket to the kitchen, the payment does (releaseHeldOrder).
            // Cash on delivery is unchanged - it is cooked as soon as the shop
            // accepts it, and the rider collects at the door.
            heldForPayment: payment === 'ONLINE',
            // A pincode outside the shop's zones (or left blank) is taken at
            // the quoted default rate instead of being refused.
            allowOutOfZoneDelivery: quote.manual,
            deliveryFee: quote.manual ? Number(quote.fee ?? 0) : undefined,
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
  /**
   * The guest's own order, readable with the unguessable key their page made.
   * Used by the /d confirmation screen to show the shop's real decision
   * (accepted / still waiting / declined) instead of promising a delivery
   * that may never come. Exposes nothing but the order's own state.
   */
  async orderStatus(orderId: string, key: string) {
    const branch = await this.resolveBranch();
    if (!orderId || !key || key.length < 8) {
      throw new NotFoundException('Order not found');
    }
    const order = await this.prisma.order.findFirst({
      where: {
        id: orderId,
        branchId: branch.id,
        clientRequestId: key,
      },
      select: {
        orderNumber: true,
        acceptance: true,
        status: true,
        cancelReason: true,
        totalAmount: true,
        deliveryFee: true,
        deliveryEtaAt: true,
        payIntent: true,
        payments: { select: { amount: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    return {
      payIntent: order.payIntent ?? 'CASH',
      // True once money has landed (gateway payments are recorded as payments).
      paid: order.status === 'PAID' || order.payments.length > 0,
      orderNumber: order.orderNumber,
      acceptance: order.acceptance,
      status: order.status,
      // Why the shop said no ("Closing soon", "Out of stock", …), if it did.
      reason: order.cancelReason ?? null,
      totalAmount: round2(
        Number(order.totalAmount) + Number(order.deliveryFee ?? 0),
      ).toFixed(2),
      etaMinutes: order.deliveryEtaAt
        ? Math.max(
            1,
            Math.round((order.deliveryEtaAt.getTime() - Date.now()) / 60_000),
          )
        : null,
    };
  }

  /**
   * Starts (or resumes) the guest's online payment for an order they placed
   * from this page. Only after the shop has accepted it, only for an order
   * placed as ONLINE, and the amount is the server's own bill: nothing the
   * phone sends can change what is charged.
   */
  async payOnline(orderId: string, key: string, origin?: string) {
    const branch = await this.resolveBranch();
    if (!orderId || !key || key.length < 8) {
      throw new NotFoundException('Order not found');
    }
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId: branch.id, clientRequestId: key },
      select: {
        id: true,
        branchId: true,
        createdById: true,
        payIntent: true,
        acceptance: true,
        status: true,
        guestName: true,
        guestPhone: true,
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.payIntent !== 'ONLINE') {
      throw new BadRequestException('This order was not placed for online payment');
    }
    if (order.acceptance === 'PENDING') {
      throw new BadRequestException('Pay after the shop accepts your order');
    }
    if (order.acceptance === 'REJECTED' || order.status === 'CANCELLED') {
      throw new BadRequestException('This order was not accepted');
    }
    return this.gatewayPayments.create(
      branch.restaurantId,
      order.branchId,
      order.id,
      order.createdById,
      {
        origin: origin?.slice(0, 200),
        customerName: order.guestName ?? undefined,
        customerPhone: order.guestPhone ?? undefined,
      },
    );
  }

  private present(
    order: {
      id: string;
      orderNumber: string;
      createdAt: Date;
      acceptance: 'NOT_REQUIRED' | 'PENDING' | 'ACCEPTED' | 'REJECTED';
      payIntent?: string | null;
      status: string;
      cancelReason: string | null;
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
      id: order.id,
      orderNumber: order.orderNumber,
      createdAt: order.createdAt,
      // A storefront order always needs a human yes, so the page shows
      // "waiting" first and only claims success once it is ACCEPTED.
      acceptance: order.acceptance,
      payIntent: order.payIntent ?? 'CASH',
      status: order.status,
      reason: order.cancelReason ?? null,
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
