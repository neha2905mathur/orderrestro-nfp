import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { CartItemDto } from '@nodedr-restaurant/types';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { round2 } from '../orders/pricing';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { GatewayPaymentsService } from '../../payment-gateways/gateway-payments.service';
import { PaymentGatewaysService } from '../../payment-gateways/payment-gateways.service';
import { OrdersService } from '../orders/orders.service';
import { RatingsService } from '../ratings/ratings.service';
import { WebPushService } from '../../push/web-push.service';
import { AllergensService } from '../allergens/allergens.service';
import { projectMenuAllergens } from '../allergens/allergen-projection';
import {
  SessionError,
  TableSessionsService,
} from '../tables/table-sessions.service';

@Injectable()
export class PublicMenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
    private readonly gateways: PaymentGatewaysService,
    private readonly gatewayPayments: GatewayPaymentsService,
    private readonly sessions: TableSessionsService,
    private readonly ratings: RatingsService,
    private readonly allergens: AllergensService,
    private readonly webPush: WebPushService,
  ) {}

  private async resolveTable(qrToken: string) {
    const table = await this.prisma.table.findUnique({
      where: { qrToken },
      include: {
        floor: { include: { branch: { include: { restaurant: true } } } },
      },
    });
    if (!table) throw new NotFoundException('This QR code is not recognized');
    // Self-heal a stale occupancy: a table shown as Occupied with no order and
    // no live session on it blocks every guest who scans the QR, and nothing
    // else will ever clear it (the staff have no bill to close). Only the
    // nothing-on-it case is touched; Reserved / Cleaning / Out of service are
    // left exactly as the staff set them.
    if (table.status === 'OCCUPIED') {
      const [openOrders, liveSessions] = await Promise.all([
        this.prisma.order.count({
          where: { tableId: table.id, status: { in: ['OPEN', 'BILLED'] } },
        }),
        // Only a session that has not expired counts as somebody being here: an
        // expired one left the table Occupied for good, because nothing closes
        // it once the phone is gone.
        this.prisma.tableSession.count({
          where: {
            tableId: table.id,
            status: 'ACTIVE',
            expiresAt: { gt: new Date() },
          },
        }),
      ]);
      if (openOrders === 0 && liveSessions === 0) {
        const freed = await this.prisma.table.update({
          where: { id: table.id },
          data: { status: 'AVAILABLE', statusSince: new Date(), statusManual: false },
        });
        return { ...table, ...freed, floor: table.floor };
      }
    }
    return table;
  }

  async getMenuByQrToken(qrToken: string) {
    const table = await this.resolveTable(qrToken);
    const branch = table.floor.branch;
    const categories = await this.menuCategoriesForBranch(branch.id);
    // Cash at the register is always possible; paying on the phone only when a gateway is switched on.
    const online = !!(await this.gateways.active(branch.restaurantId));
    return {
      branchName: branch.name,
      currency: branch.restaurant.currency,
      // The guest page previews prices. EXCLUSIVE branches store pre-tax
      // prices, so the page must know to gross them up before displaying them.
      taxMode: branch.taxMode,
      timezone: branch.restaurant.timezone,
      tableName: table.name ?? `Table ${table.number}`,
      categories,
      payments: { cash: true, online },
      // The table QR only says WHICH table. Ordering needs the live table code that staff open (see TableSessionsService).
      session: { required: branch.restaurant.requireTableSession },
    };
  }

  /**
   * An identified visit on the QR page: merge the customer by mobile number
   * and count the scan. Runs when the page opens with saved details and when
   * the name + mobile form is submitted, so every identified visit counts once.
   */
  async recordScan(qrToken: string, name: string | undefined, phone: string) {
    const table = await this.resolveTable(qrToken);
    const branchId = table.floor.branchId;
    const existing = await this.prisma.customer.findFirst({
      where: { branchId, phone },
    });
    if (existing) {
      await this.prisma.customer.update({
        where: { id: existing.id },
        data: {
          scanCount: { increment: 1 },
          ...(name && !existing.name ? { name } : {}),
        },
      });
    } else {
      await this.prisma.customer.create({
        data: { branchId, phone, name: name ?? null, scanCount: 1 },
      });
    }
    return { ok: true };
  }

  /** Customer-visible menu tree, shared by the table-QR page and the kiosk. */
  async menuCategoriesForBranch(branchId: string) {
    const categories = await this.prisma.menuCategory.findMany({
      where: { branchId, isActive: true, showOnWebsite: true },
      orderBy: { sortOrder: 'asc' },
      include: {
        items: {
          // Weighed items need a weight at the till; customer channels have
          // no weight entry yet, so they stay off the public/kiosk menu
          // instead of failing at checkout with a missing weight.
          where: { isActive: true, soldByWeight: false },
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            name: true,
            description: true,
            imageUrl: true,
            price: true,
            halfPrice: true,
            pausedUntil: true,
            taxRatePercent: true,
            isVeg: true,
            isVegan: true,
            spiceLevel: true,
            allergens: true,
            modifierGroups: {
              orderBy: { sortOrder: 'asc' },
              select: {
                modifierGroup: {
                  select: {
                    id: true,
                    name: true,
                    minSelect: true,
                    maxSelect: true,
                    isRequired: true,
                    modifiers: {
                      where: { isActive: true },
                      orderBy: { sortOrder: 'asc' },
                      select: {
                        id: true,
                        name: true,
                        priceAdjustment: true,
                        isDefault: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const summaries = await this.allergens.publicSummaries(branchId);
    // Real customer photos from ratings: newest first, up to 3 per dish.
    const photos = await this.prisma.orderRating.findMany({
      where: { branchId, photoUrl: { not: null }, menuItemId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { menuItemId: true, photoUrl: true },
    });
    const photosByItem = new Map<string, string[]>();
    for (const ph of photos) {
      if (!ph.menuItemId || !ph.photoUrl) continue;
      const list = photosByItem.get(ph.menuItemId) ?? [];
      if (list.length < 3) list.push(ph.photoUrl);
      photosByItem.set(ph.menuItemId, list);
    }
    return categories.map((category) => ({
      ...category,
      items: projectMenuAllergens(category.items, summaries).map((item) => ({
        ...item,
        customerPhotos: photosByItem.get(item.id) ?? [],
      })),
    }));
  }

  /**
   * Claim an idempotency key BEFORE creating the order. The row has no FK on
   * orderId, so a short-lived placeholder marks "in progress"; a retry waits
   * for the winner to fill the real order id. Stale placeholders are Recycled
   * so a crash cannot lock a key forever.
   */
  private async claimKey(branchId: string, key: string) {
    const where = { branchId_key: { branchId, key } };
    for (let attempt = 0; attempt < 2; attempt++) {
      const placeholder = `pending:${randomUUID()}`;
      try {
        const claim = await this.prisma.publicOrderKey.create({
          data: { branchId, key, orderId: placeholder },
        });
        return claim.id;
      } catch (e) {
        if (!(
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        ))
          throw e;
        const seen = await this.prisma.publicOrderKey.findUnique({ where });
        if (seen && !seen.orderId.startsWith('pending:')) return null;
        const stale =
          seen &&
          seen.createdAt.getTime() < Date.now() - 60_000 &&
          seen.orderId.startsWith('pending:');
        if (!stale) {
          for (let i = 0; i < 20; i++) {
            await new Promise((r) => setTimeout(r, 50));
            const now = await this.prisma.publicOrderKey.findUnique({ where });
            if (now && !now.orderId.startsWith('pending:')) return null;
          }
          throw new ConflictException(
            'A duplicate order is still being created. Try again shortly.',
          );
        }
        await this.prisma.publicOrderKey.delete({ where: { id: seen.id } });
      }
    }
    throw new ConflictException('Could not claim this order request');
  }

  private async confirmKey(id: string, orderId: string) {
    await this.prisma.publicOrderKey.update({
      where: { id },
      data: { orderId },
    });
  }

  private async releaseKey(id: string) {
    await this.prisma.publicOrderKey
      .delete({ where: { id } })
      .catch(() => undefined);
  }

  async createOrder(
    qrToken: string,
    items: CartItemDto[],
    guestName: string,
    opts: {
      guestPhone?: string;
      payment?: 'CASH' | 'ONLINE';
      idempotencyKey?: string;
      sessionToken?: string;
      accessToken?: string;
      orderToken?: string;
    } = {},
  ) {
    const table = await this.resolveTable(qrToken);
    const branchId = table.floor.branchId;
    // Dine-in ordering needs a live session grant or a verified tag tap; a photographed or shared static QR is not enough.
    const via = await this.authoriseTable(table, opts);
    // One visit at a time: while the table is anything but Available, only the
    // device that placed the running order (it holds a session grant) may add
    // to it. Any other phone scanning the same QR gets a clear "in use" answer
    // until the staff mark the table Available again.
    if (table.status !== 'AVAILABLE') {
      const allowed = await this.hasVisitProof(
        table.id,
        opts.sessionToken,
        opts.orderToken,
      );
      if (!allowed) {
        throw new SessionError(
          'This table is in use right now. Please wait for the staff to free it, or ask them for help.',
          'TABLE_IN_USE',
        );
      }
    }

    // Claim before creating: two concurrent submissions of the same basket
    // must produce one order (and one kitchen ticket), not two.
    const claimId = opts.idempotencyKey
      ? await this.claimKey(branchId, opts.idempotencyKey)
      : null;
    if (claimId === null && opts.idempotencyKey) {
      const seen = await this.prisma.publicOrderKey.findUnique({
        where: {
          branchId_key: { branchId, key: opts.idempotencyKey },
        },
      });
      return {
        ...(await this.ordersService.getOrder(branchId, seen!.orderId)),
        duplicate: true,
        ratingToken: this.ratings.issue(seen!.orderId),
      };
    }
    if (
      opts.payment === 'ONLINE' &&
      !(await this.gateways.active(table.floor.branch.restaurantId))
    ) {
      if (claimId) await this.releaseKey(claimId);
      throw new BadRequestException(
        'Paying on your phone is not available here. Please choose cash at the register.',
      );
    }

    // Merge the guest into the customer list by mobile number: repeat
    // visitors land on the same customer, and the bill carries the number.
    let customerId: string | undefined;
    if (opts.guestPhone) {
      const existing = await this.prisma.customer.findFirst({
        where: { branchId, phone: opts.guestPhone },
      });
      if (existing) {
        customerId = existing.id;
        if (guestName && !existing.name) {
          await this.prisma.customer.update({
            where: { id: existing.id },
            data: { name: guestName },
          });
        }
      } else {
        customerId = (
          await this.prisma.customer.create({
            data: { branchId, phone: opts.guestPhone, name: guestName || null },
          })
        ).id;
      }
    }

    let result: Awaited<ReturnType<PublicMenuService['createOrAdd']>>;
    try {
      result = await this.createOrAdd(
        table,
        branchId,
        items,
        guestName,
        opts.payment,
        opts.guestPhone,
        customerId,
      );
      if (claimId) await this.confirmKey(claimId, result.id);
    } catch (e) {
      if (claimId) await this.releaseKey(claimId);
      throw e;
    }
    // A guest who got in by tapping the tag has no session yet or is joining one: the first accepted order opens the
    // table (once), and the phone gets a session grant so it can pay and order again without tapping.
    let sessionGrant: string | undefined;
    if (via === 'ACCESS' || via === 'NONE') {
      const session = await this.sessions.ensureSession(
        branchId,
        table.id,
        via === 'ACCESS' ? 'NFC' : 'GUEST_ORDER',
      );
      sessionGrant = await this.sessions.grantFor(session.id);
    }
    // Staff hear about it even with the site closed. A push that fails must never
    // cost the guest their order, so it is fire and forget.
    this.webPush.sendToRestaurant(table.floor.branch.restaurantId, {
      title: result.orderNumber ? `New order ${result.orderNumber}` : 'New order',
      body: `${guestName} · table ${table.number} · ${items.length} item${items.length === 1 ? '' : 's'}`,
      path: '/orders',
      tag: `order-${result.id}`,
    });
    // The way to rate THIS order later, made by the server and handed only to the phone that placed it.
    return {
      ...result,
      ratingToken: this.ratings.issue(result.id),
      ...(sessionGrant ? { sessionGrant } : {}),
    };
  }

  private async createOrAdd(
    table: Awaited<ReturnType<PublicMenuService['resolveTable']>>,
    branchId: string,
    items: CartItemDto[],
    guestName: string,
    payment?: 'CASH' | 'ONLINE',
    guestPhone?: string,
    customerId?: string,
  ) {
    // A guest who already ordered once this visit and scans again to add more should land on the same
    // tab, not open a second order for the table; mirrors how staff add a round from the POS.
    const openOrder = await this.prisma.order.findFirst({
      where: { branchId, tableId: table.id, status: 'OPEN' },
    });
    // Only merge into this guest's own QR tab with a compatible payment choice.
    // A staff order or an online-held tab must never absorb a cash round (or
    // vice versa): addItems starts kitchen tickets immediately otherwise.
    const sameGuest =
      !openOrder?.guestName || !guestName || openOrder.guestName === guestName;
    const paymentCompatible = openOrder
      ? !payment ||
        (payment === 'ONLINE'
          ? openOrder.payIntent === 'ONLINE'
          : openOrder.payIntent !== 'ONLINE')
      : false;
    if (
      openOrder &&
      openOrder.type === 'QR_ORDER' &&
      openOrder.channel === 'ONLINE' &&
      sameGuest &&
      paymentCompatible
    ) {
      if (payment) {
        await this.prisma.order.update({
          where: { id: openOrder.id },
          data: {
            payIntent: payment,
            heldForPayment: payment === 'ONLINE',
          },
        });
      }
      if (!openOrder.customerId && (customerId || guestPhone)) {
        await this.prisma.order.update({
          where: { id: openOrder.id },
          data: {
            ...(customerId ? { customerId } : {}),
            ...(guestPhone ? { guestPhone } : {}),
          },
        });
      }
      return this.ordersService.addItems(branchId, openOrder.id, items, {
        enforceModifierLimits: true,
        websiteOnly: true,
      });
    }

    // A guest scanning a QR code has no staff account, but Order.createdById is a required FK: attribute the
    // order to whoever is on the floor for this table, falling back to any staff member of the branch.
    const createdById =
      table.assignedWaiterId ??
      (
        await this.prisma.userBranch.findFirst({
          where: { branchId },
          orderBy: { userId: 'asc' },
        })
      )?.userId;
    if (!createdById)
      throw new NotFoundException(
        'This branch has no staff to receive the order',
      );

    return this.ordersService.createOrder(
      branchId,
      createdById,
      {
        type: 'QR_ORDER',
        tableId: table.id,
        guestName,
        guestPhone,
        customerId,
        items,
      },
      // ONLINE: the kitchen waits for the confirmed payment. CASH: a person
      // always accepts the order first; only then does the kitchen see it.
      // The money is taken at the register; the order stays unpaid until
      // they record it.
      {
        channel: 'ONLINE',
        payIntent: payment,
        heldForPayment: payment === 'ONLINE',
        requireAcceptance: payment !== 'ONLINE',
        alwaysManualConfirm: payment !== 'ONLINE',
      },
    );
  }

  /**
   * Who may act at this table. 'NONE': the restaurant does not require sessions. 'GRANT': the phone holds a session grant.
   * 'ACCESS': the phone proved it is at the table with a verified tag tap (the first order then opens or joins the
   * session). A failed or missing proof never falls back to ordinary access: it is an error the guest page explains.
   */
  private async authoriseTable(
    table: Awaited<ReturnType<PublicMenuService['resolveTable']>>,
    o: { sessionToken?: string; accessToken?: string },
  ): Promise<'NONE' | 'GRANT' | 'ACCESS'> {
    const r = table.floor.branch.restaurant;
    if (!r.requireTableSession) return 'NONE';
    if (o.sessionToken) {
      try {
        await this.sessions.assertGrant(table.id, o.sessionToken);
        return 'GRANT';
      } catch (e) {
        if (!o.accessToken) throw e;
      }
    }
    if (o.accessToken) {
      if (!r.nfcTablesEnabled) {
        throw new SessionError(
          'Table tags are not switched on here. Please enter the table code the staff gave you.',
          'TABLE_SESSION_REQUIRED',
        );
      }
      await this.sessions.assertAccess(table.id, o.accessToken);
      if (!r.autoTableSessions && !(await this.sessions.hasLive(table.id))) {
        throw new SessionError(
          'This table has not been opened yet. Please ask the staff.',
          'TABLE_SESSION_REQUIRED',
        );
      }
      return 'ACCESS';
    }
    await this.sessions.assertGrant(table.id, o.sessionToken);
    return 'GRANT';
  }

  private async tableOrder(
    qrToken: string,
    orderId: string,
    sessionToken?: string,
    orderToken?: string,
  ) {
    const table = await this.resolveTable(qrToken);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tableId: table.id, status: 'OPEN' },
    });
    if (!order)
      throw new NotFoundException('That order is not open at this table');
    // The static QR is printed, photographed and shared. It must never be
    // enough to pay for an order or release one the kitchen is waiting to
    // cook, regardless of whether the restaurant opted into table sessions.
    // With sessions switched off, the signed per-order token handed out when
    // the order was placed proves this phone placed it (the QR alone does not).
    const ownsOrder =
      !table.floor.branch.restaurant.requireTableSession &&
      this.ratings.ownsOrder(orderToken, order.id);
    if (
      !ownsOrder &&
      (table.floor.branch.restaurant.requireTableSession ||
        order.payIntent === 'ONLINE' ||
        order.heldForPayment)
    ) {
      await this.sessions.assertGrant(table.id, sessionToken);
    }
    return { table, order };
  }

  /** The guest trades the staff's code for a grant, or the page asks whether its saved grant is still good. */
  async joinSession(
    qrToken: string,
    code: string,
    source?: string,
    joinToken?: string,
  ) {
    const table = await this.resolveTable(qrToken);
    if (joinToken)
      return this.sessions.joinWithToken(table.id, joinToken, source);
    return this.sessions.join(table.id, code, source);
  }

  async sessionState(qrToken: string, token?: string) {
    const table = await this.resolveTable(qrToken);
    return {
      required: table.floor.branch.restaurant.requireTableSession,
      ...(await this.sessions.publicState(table.id, token)),
    };
  }

  /** Start (or restart after a failure) the guest's online payment. The amount always comes from the server bill. */
  async payOnline(
    qrToken: string,
    orderId: string,
    origin?: string,
    sessionToken?: string,
    orderToken?: string,
  ) {
    const { table, order } = await this.tableOrder(
      qrToken,
      orderId,
      sessionToken,
      orderToken,
    );
    if (order.payIntent !== 'ONLINE')
      throw new BadRequestException(
        'This order was not placed for online payment',
      );
    const pay = await this.gatewayPayments.create(
      table.floor.branch.restaurantId,
      order.branchId,
      order.id,
      order.createdById,
      { origin },
    );
    return pay;
  }

  /**
   * The guest calls their own order off before the kitchen starts it. Once a
   * ticket is cooking only the staff can cancel (they know what is already on
   * the fire). No money has moved at this point, so there is nothing to
   * reverse; an order that already took a payment is refused here and stays a
   * staff/refund job.
   */
  async cancelOrderByGuest(
    qrToken: string,
    orderId: string,
    sessionToken?: string,
    orderToken?: string,
    reason?: string,
  ) {
    const { table, order } = await this.tableOrder(
      qrToken,
      orderId,
      sessionToken,
      orderToken,
    );
    const kots = await this.prisma.kot.findMany({
      where: { orderId },
      select: { status: true },
    });
    const started = kots.some(
      (k) => k.status !== 'NEW' && k.status !== 'CANCELLED' && k.status !== 'REJECTED',
    );
    if (started)
      throw new ConflictException(
        'The kitchen has already started this order - please ask the staff to cancel it',
      );
    const cleaned =
      typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
    await this.ordersService.cancelOrder(
      order.branchId,
      order.id,
      order.createdById,
      cleaned || 'Cancelled by the guest from their phone',
      { source: 'CUSTOMER' },
    );
    // The counter and the kitchen hear it at once, even with the dashboard shut.
    this.webPush.sendToRestaurant(table.floor.branch.restaurantId, {
      title: order.orderNumber
        ? `Order cancelled by guest ${order.orderNumber}`
        : 'Order cancelled by guest',
      body: `Table ${table.number} \u00b7 nothing was charged`,
      path: '/orders',
      tag: `cancel-${order.id}`,
    });
    return { cancelled: true, orderNumber: order.orderNumber };
  }

  /** The guest could not pay online (or changed their mind) and will pay at the register: send it to the kitchen. */
  async switchToCash(
    qrToken: string,
    orderId: string,
    sessionToken?: string,
    orderToken?: string,
  ) {
    const { order } = await this.tableOrder(
      qrToken,
      orderId,
      sessionToken,
      orderToken,
    );
    if (order.payIntent !== 'ONLINE')
      throw new ConflictException(
        'This order is already set to pay at the register',
      );
    // An online payment that is mid-flight must be allowed to finish or fail first.
    const inflight = await this.prisma.gatewayPayment.findFirst({
      where: {
        orderId,
        status: 'CREATED',
        createdAt: { gt: new Date(Date.now() - 2 * 60_000) },
      },
    });
    if (inflight)
      throw new ConflictException(
        'A payment was just started. Wait a minute for it to finish, or try again.',
      );
    // Switching to counter payment turns this into a cash order, and every
    // cash order waits for the staff to accept it before the kitchen sees it.
    const flipped = await this.prisma.order.updateMany({
      where: {
        id: orderId,
        payIntent: 'ONLINE',
        heldForPayment: true,
        status: { not: 'CANCELLED' },
      },
      data: { payIntent: 'CASH', heldForPayment: false, acceptance: 'PENDING' },
    });
    if (flipped.count === 0)
      throw new ConflictException(
        'This order is not waiting for an online payment anymore',
      );
    this.realtime.emitToBranch(order.branchId, 'order.updated', {
      id: orderId,
      acceptance: 'PENDING',
    });
    try {
      await this.notifications.notifyByPermission(
        order.branchId,
        'orders.accept',
        {
          type: 'order.pending',
          title: 'New online order — accept?',
          body: `Order ${order.orderNumber} will pay at the counter`,
          entity: 'Order',
          entityId: orderId,
        },
      );
    } catch {
      /* a notification failure must not fail the switch */
    }
    return { ok: true };
  }

  /**
   * The device running this visit proves itself two ways: the table session
   * grant it got with the first order, or the signed per-order token it got
   * at checkout (survives the table being freed and marked occupied again,
   * which closes table sessions).
   */
  private async hasVisitProof(
    tableId: string,
    sessionToken?: string,
    orderToken?: string,
  ) {
    try {
      await this.sessions.assertGrant(tableId, sessionToken);
      return true;
    } catch {
      /* fall through to the per-order token */
    }
    if (orderToken) {
      const open = await this.prisma.order.findFirst({
        where: { tableId, status: { in: ['OPEN', 'BILLED'] } },
        select: { id: true },
      });
      if (open && this.ratings.ownsOrder(orderToken, open.id)) return true;
    }
    return false;
  }

  /** Live status of the table's current tab, for the guest's QR page. */
  async getStatus(qrToken: string, sessionToken?: string, orderToken?: string) {
    const table = await this.resolveTable(qrToken);
    // The visit grant is worth knowing even when sessions are optional: it is
    // how this device proves it belongs to the table's current visit.
    let granted = true;
    try {
      await this.sessions.assertGrant(table.id, sessionToken);
    } catch {
      granted = false;
    }
    const trusted = granted || !table.floor.branch.restaurant.requireTableSession;
    // While the table is not Available, only the device holding this visit's
    // proof may see the live order; every other phone scanning the
    // same QR gets "table in use" until the staff free the table.
    if (table.status !== 'AVAILABLE') {
      const allowed = await this.hasVisitProof(
        table.id,
        sessionToken,
        orderToken,
      );
      if (!allowed) return { order: null, openRequests: [], tableInUse: true };
    }
    const orderSelect = {
      id: true,
      orderNumber: true,
      status: true,
      // Who took the order off the floor (staff, guest, kitchen) so the guest's
      // cancelled screen can say the right thing instead of blaming the kitchen.
      cancelSource: true,
      acceptance: true,
      payIntent: true,
      heldForPayment: true,
      totalAmount: true,
      items: {
        select: {
          id: true,
          menuItemId: true,
          nameSnapshot: true,
          quantity: true,
          status: true,
        },
      },
      kots: { select: { status: true } },
    } as const;
    const found = await this.prisma.order.findFirst({
      where: {
        tableId: table.id,
        OR: [
          { status: { in: ['OPEN', 'BILLED'] } },
          {
            status: 'PAID',
            createdAt: { gt: new Date(Date.now() - 3 * 3_600_000) },
          },
          // A just-cancelled order stays visible for 15 minutes so the guest's
          // phone can show the red "order cancelled" screen instead of the
          // order simply vanishing.
          {
            status: 'CANCELLED',
            updatedAt: { gt: new Date(Date.now() - 15 * 60_000) },
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: orderSelect,
    });
    // A cancellation is only this device's news. The guest whose order it was
    // keeps the red screen (their visit grant or per-order token proves it),
    // while a phone that merely scans the same table afterwards sees the
    // normal name/menu flow instead of somebody else's cancelled order.
    let order = found;
    if (
      found &&
      found.status === 'CANCELLED' &&
      !granted &&
      !(orderToken && this.ratings.ownsOrder(orderToken, found.id))
    ) {
      order = await this.prisma.order.findFirst({
        where: { tableId: table.id, status: { in: ['OPEN', 'BILLED'] } },
        orderBy: { createdAt: 'desc' },
        select: orderSelect,
      });
    }
    const requests = await this.prisma.tableRequest.findMany({
      where: { tableId: table.id, resolvedAt: null },
      select: { type: true },
    });
    if (!order)
      return { order: null, openRequests: requests.map((r) => r.type) };

    // One honest line for the guest, derived only from what is true on the server.
    const k = order.kots
      .map((x) => x.status)
      .filter((s) => s !== 'CANCELLED' && s !== 'REJECTED');
    const kitchen = order.heldForPayment
      ? 'WAITING_PAYMENT'
      : k.length === 0
        ? 'SENT'
        : k.every((s) => s === 'SERVED')
          ? 'SERVED'
          : k.every((s) => s === 'READY' || s === 'SERVED')
            ? 'READY'
            : k.some((s) => s === 'PREPARING' || s === 'ACCEPTED')
              ? 'PREPARING'
              : 'NEW';
    const lastPay = await this.prisma.gatewayPayment.findFirst({
      where: { orderId: order.id },
      orderBy: { createdAt: 'desc' },
      select: { status: true },
    });
    const call = await this.prisma.buzzerCall.findFirst({
      where: { orderId: order.id },
      orderBy: { createdAt: 'desc' },
      select: { state: true },
    });
    // A photographed QR must not expose the live bill to somebody who never
    // joined this table's session.
    if (!trusted) {
      return {
        order: {
          id: order.id,
          status: order.status,
          paid: order.status === 'PAID',
          kitchen,
          paged: !!call && ['PENDING', 'SENT'].includes(call.state),
        },
        openRequests: requests.map((r) => r.type),
      };
    }
    // The guest's own cancel request, if they made one, and what it means for
    // their money. Only ever the truth the server holds: a request is not an
    // approval, and a refund is never promised until staff actually do it.
    const cancelRequest = await this.prisma.orderCancelRequest.findFirst({
      where: { orderId: order.id },
      orderBy: { requestedAt: 'desc' },
      select: { status: true, requestedAt: true, decidedAt: true, decisionNote: true },
    });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropped on purpose: the guest never sees kitchen tickets
    const { kots: _kitchenTickets, ...rest } = order;
    return {
      order: {
        ...rest,
        paid: order.status === 'PAID',
        kitchen,
        cancelRequest: cancelRequest
          ? {
              status: cancelRequest.status,
              requestedAt: cancelRequest.requestedAt.toISOString(),
              decidedAt: cancelRequest.decidedAt?.toISOString() ?? null,
              // Staff note is shown as written; the money line is ours and is
              // only ever "ask the counter" - the app cannot promise a date.
              note: cancelRequest.decisionNote ?? null,
            }
          : null,
        // FAILED / EXPIRED tell the page to offer "try again" or "pay at the register"; never "paid".
        lastPayment: lastPay?.status ?? null,
        paged: !!call && ['PENDING', 'SENT'].includes(call.state),
      },
      openRequests: requests.map((r) => r.type),
    };
  }

  /**
   * A guest asks the restaurant to cancel an order they cannot cancel
   * themselves: it is already paid, or the kitchen has started. Staff decide.
   * Nothing here moves money - an approved request still needs a person to
   * press Refund, because only a human can judge a refund.
   */
  async requestCancel(
    qrToken: string,
    orderId: string,
    sessionToken?: string,
    orderToken?: string,
    reason?: string,
  ) {
    // A PAID order is not "open", so this cannot use tableOrder: the guest
    // who already paid is exactly who needs to ask. Same ownership proof as
    // the receipt - the visit grant or the token from placing the order.
    const table = await this.resolveTable(qrToken);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tableId: table.id },
    });
    if (!order) throw new NotFoundException('Order not found');
    const ownsOrder =
      (!table.floor.branch.restaurant.requireTableSession &&
        this.ratings.ownsOrder(orderToken, order.id)) ||
      (await this.hasVisitProof(table.id, sessionToken, orderToken));
    if (!ownsOrder)
      throw new ForbiddenException('This order is not on this device');
    if (order.status === 'CANCELLED')
      throw new ConflictException('This order is already cancelled');
    const existing = await this.prisma.orderCancelRequest.findFirst({
      where: { orderId, status: 'PENDING' },
      select: { id: true, requestedAt: true },
    });
    if (existing) return { requested: true, alreadyRequested: true };
    const paid = await this.prisma.payment.count({ where: { orderId } });
    const kots = await this.prisma.kot.findMany({
      where: { orderId },
      select: { status: true },
    });
    const started = kots.some(
      (k) => k.status !== 'NEW' && k.status !== 'CANCELLED' && k.status !== 'REJECTED',
    );
    if (paid === 0 && !started) {
      throw new BadRequestException(
        'You can still cancel this order yourself - tap Cancel order',
      );
    }
    const cleaned = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
    await this.prisma.orderCancelRequest.create({
      data: {
        orderId: order.id,
        branchId: order.branchId,
        reason: cleaned || null,
      },
    });
    this.webPush.sendToRestaurant(table.floor.branch.restaurantId, {
      title: order.orderNumber
        ? `Cancel request ${order.orderNumber}`
        : 'Cancel request',
      body: `Table ${table.number}${paid > 0 ? ' \u00b7 paid online' : ''} - open Orders to approve or reject`,
      path: '/orders',
      tag: `cancelreq-${order.id}`,
    });
    this.realtime.emitToBranch(order.branchId, 'order.updated', {
      id: order.id,
      cancelRequest: 'PENDING',
    });
    return { requested: true, alreadyRequested: false };
  }

  /**
   * The guest's own bill, for saving or printing. Read-only and limited to the
   * order this phone placed (visit grant or per-order token), and only once the
   * bill exists in some form.
   */
  async receipt(
    qrToken: string,
    orderId: string,
    sessionToken?: string,
    orderToken?: string,
  ) {
    const table = await this.resolveTable(qrToken);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tableId: table.id },
      include: {
        items: { select: { id: true, nameSnapshot: true, quantity: true, lineTotal: true, taxRateSnapshot: true, discountPercent: true, discountAmount: true, hsnCodeSnapshot: true } },
        payments: { select: { method: true, amount: true, createdAt: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    const owns =
      (!table.floor.branch.restaurant.requireTableSession &&
        this.ratings.ownsOrder(orderToken, order.id)) ||
      (await this.hasVisitProof(table.id, sessionToken, orderToken));
    if (!owns)
      throw new ForbiddenException('This order is not on this device');
    const restaurant = await this.prisma.branch.findUnique({
      where: { id: table.floor.branchId },
      select: {
        name: true,
        address: true,
        gstNumber: true,
        phone: true,
        restaurant: { select: { currency: true } },
      },
    });
    const items = order.items.map((i) => ({
      name: i.nameSnapshot,
      quantity: i.quantity,
      lineTotal: Number(i.lineTotal),
      taxRatePercent: Number(i.taxRateSnapshot),
      discountPercent: i.discountPercent ? Number(i.discountPercent) : null,
      discountAmount: i.discountAmount ? Number(i.discountAmount) : null,
      hsnCode: i.hsnCodeSnapshot ?? null,
    }));
    const taxByRate = new Map<number, number>();
    for (const i of items) {
      const rate = i.taxRatePercent;
      const rateFrac = rate / 100;
      const tax = rateFrac > 0 ? i.lineTotal - i.lineTotal / (1 + rateFrac) : 0;
      taxByRate.set(rate, (taxByRate.get(rate) ?? 0) + tax);
    }
    return {
      orderNumber: order.orderNumber,
      status: order.status,
      placedAt: order.createdAt.toISOString(),
      tableNumber: table.number,
      guestName: order.guestName,
      // The receipt prints money, so it carries the currency: without it the
      // guest page had nothing to format with and showed a dash for every amount.
      currency: restaurant?.restaurant.currency ?? 'INR',
      restaurant: restaurant
        ? {
            name: restaurant.name,
            address: restaurant.address,
            gstNumber: restaurant.gstNumber,
            phone: restaurant.phone,
          }
        : null,
      items,
      subtotal: Number(order.subtotal),
      discountAmount: Number(order.discountAmount),
      taxAmount: Number(order.taxAmount),
      total: Number(order.totalAmount),
      taxLines: [...taxByRate.entries()].map(([rate, amount]) => ({
        rate,
        amount: round2(amount),
      })),
      payments: order.payments.map((p) => ({
        method: p.method,
        amount: Number(p.amount),
        at: p.createdAt.toISOString(),
      })),
    };
  }

  /** This phone asks to hear about its own order (accepted, ready). */
  async subscribeOrderPush(
    qrToken: string,
    orderId: string,
    sub: { endpoint: string; p256dh: string; auth: string },
    sessionToken?: string,
    orderToken?: string,
  ) {
    const { order } = await this.tableOrder(
      qrToken,
      orderId,
      sessionToken,
      orderToken,
    );
    if (
      typeof sub?.endpoint !== 'string' ||
      typeof sub.p256dh !== 'string' ||
      typeof sub.auth !== 'string' ||
      sub.endpoint.length > 500
    ) {
      throw new BadRequestException('Bad push subscription');
    }
    await this.webPush.subscribeOrder(order.id, {
      endpoint: sub.endpoint,
      p256dh: sub.p256dh,
      auth: sub.auth,
      pagePath: `/order/${qrToken}`,
    });
    return { ok: true };
  }

  /** "Call waiter" / "Bring the bill". One open request per type per table. */
  async createRequest(
    qrToken: string,
    type: 'WAITER' | 'BILL',
    sessionToken?: string,
    accessToken?: string,
  ) {
    const table = await this.resolveTable(qrToken);
    await this.authoriseTable(table, { sessionToken, accessToken });
    const branchId = table.floor.branchId;
    const existing = await this.prisma.tableRequest.findFirst({
      where: { tableId: table.id, type, resolvedAt: null },
    });
    if (existing) return { ok: true, alreadyRequested: true };

    const request = await this.prisma.tableRequest.create({
      data: { branchId, tableId: table.id, type },
    });
    this.realtime.emitToBranch(branchId, 'table.request', { id: request.id });
    const tableName = table.name ?? `Table ${table.number}`;
    try {
      await this.notifications.notifyByPermission(branchId, 'tables.manage', {
        type: type === 'BILL' ? 'table.bill' : 'table.waiter',
        title:
          type === 'BILL'
            ? `${tableName} wants the bill`
            : `${tableName} needs a waiter`,
        body: 'Requested from the table QR code',
        entity: 'Table',
        entityId: table.id,
      });
    } catch {
      // Best-effort: the request row and live event already exist.
    }
    return { ok: true, alreadyRequested: false };
  }
}
