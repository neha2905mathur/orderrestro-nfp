import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Req,
  UsePipes,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import {
  publicOrderSchema,
  publicScanSchema,
  publicRequestSchema,
} from '@nodedr-restaurant/types';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PublicMenuService } from './public-menu.service';

// Deliberately unauthenticated — this is the customer-facing table-QR menu
// and ordering flow. No @Auth() here on purpose: a guest scanning a table's
// QR code has no account. Only reachable by the opaque per-table qrToken,
// never by a guessable id — see TablesService.rotateQrToken.
@ApiTags('public')
@Controller('v1/public')
export class PublicMenuController {
  constructor(private readonly publicMenuService: PublicMenuService) {}

  @Get('menu/:qrToken')
  getMenu(@Param('qrToken') qrToken: string) {
    return this.publicMenuService.getMenuByQrToken(qrToken);
  }

  // Tighter than the app-wide default (300/min) — this is unauthenticated
  // and directly creates kitchen tickets, so it's a more attractive abuse
  // target than an authenticated staff endpoint.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('menu/:qrToken/order')
  @UsePipes(new ZodValidationPipe(publicOrderSchema))
  createOrder(
    @Param('qrToken') qrToken: string,
    @Body() body: unknown,
    @Headers('x-table-session') sessionToken?: string,
    @Headers('x-table-access') accessToken?: string,
    @Headers('x-order-token') orderToken?: string,
  ) {
    const { items, guestName, guestPhone, payment, idempotencyKey } = body as {
      items: never;
      guestName: string;
      guestPhone: string;
      payment?: 'CASH' | 'ONLINE';
      idempotencyKey?: string;
    };
    return this.publicMenuService.createOrder(qrToken, items, guestName, {
      guestPhone,
      payment,
      idempotencyKey,
      sessionToken,
      accessToken,
      orderToken,
    });
  }

  // The QR page reports an identified visit: merge the customer by mobile
  // number and count the scan, so the admin list shows who came how often.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('menu/:qrToken/scan')
  @UsePipes(new ZodValidationPipe(publicScanSchema))
  recordScan(@Param('qrToken') qrToken: string, @Body() body: unknown) {
    const { name, phone } = body as { name?: string; phone: string };
    return this.publicMenuService.recordScan(qrToken, name, phone);
  }

  // Starts the guest's online payment (Stripe or whichever gateway is on). The amount is the server's bill.
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @Post('menu/:qrToken/orders/:orderId/pay-online')
  payOnline(
    @Param('qrToken') qrToken: string,
    @Param('orderId') orderId: string,
    @Body() body: { origin?: string },
    @Headers('x-table-session') sessionToken?: string,
    @Headers('x-order-token') orderToken?: string,
  ) {
    return this.publicMenuService.payOnline(
      qrToken,
      orderId,
      typeof body?.origin === 'string' ? body.origin.slice(0, 200) : undefined,
      sessionToken,
      orderToken,
    );
  }

  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Post('menu/:qrToken/orders/:orderId/cancel-request')
  requestCancel(
    @Param('qrToken') qrToken: string,
    @Param('orderId') orderId: string,
    @Body() body: { reason?: string },
    @Headers('x-table-session') sessionToken?: string,
    @Headers('x-order-token') orderToken?: string,
  ) {
    return this.publicMenuService.requestCancel(
      qrToken,
      orderId,
      sessionToken,
      orderToken,
      typeof body?.reason === 'string' ? body.reason : undefined,
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('menu/:qrToken/orders/:orderId/receipt')
  receipt(
    @Param('qrToken') qrToken: string,
    @Param('orderId') orderId: string,
    @Headers('x-table-session') sessionToken?: string,
    @Headers('x-order-token') orderToken?: string,
  ) {
    return this.publicMenuService.receipt(
      qrToken,
      orderId,
      sessionToken,
      orderToken,
    );
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('menu/:qrToken/orders/:orderId/push-subscribe')
  subscribeOrderPush(
    @Param('qrToken') qrToken: string,
    @Param('orderId') orderId: string,
    @Body() body: { endpoint?: string; p256dh?: string; auth?: string },
    @Headers('x-table-session') sessionToken?: string,
    @Headers('x-order-token') orderToken?: string,
  ) {
    return this.publicMenuService.subscribeOrderPush(
      qrToken,
      orderId,
      {
        endpoint: body?.endpoint as string,
        p256dh: body?.p256dh as string,
        auth: body?.auth as string,
      },
      sessionToken,
      orderToken,
    );
  }

  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Post('menu/:qrToken/orders/:orderId/cancel')
  cancelOrder(
    @Param('qrToken') qrToken: string,
    @Param('orderId') orderId: string,
    @Body() body: { reason?: string },
    @Headers('x-table-session') sessionToken?: string,
    @Headers('x-order-token') orderToken?: string,
  ) {
    return this.publicMenuService.cancelOrderByGuest(
      qrToken,
      orderId,
      sessionToken,
      orderToken,
      typeof body?.reason === 'string' ? body.reason : undefined,
    );
  }

  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @Post('menu/:qrToken/orders/:orderId/pay-cash')
  payCash(
    @Param('qrToken') qrToken: string,
    @Param('orderId') orderId: string,
    @Headers('x-table-session') sessionToken?: string,
    @Headers('x-order-token') orderToken?: string,
  ) {
    return this.publicMenuService.switchToCash(
      qrToken,
      orderId,
      sessionToken,
      orderToken,
    );
  }

  // Wrong codes are also counted per session on the server (locks after 8); this is the outer rate limit.
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Post('menu/:qrToken/session')
  joinSession(
    @Param('qrToken') qrToken: string,
    @Body() body: { code?: string; joinToken?: string },
    @Req() req: Request,
  ) {
    return this.publicMenuService.joinSession(
      qrToken,
      typeof body?.code === 'string' ? body.code.slice(0, 20) : '',
      req.ip,
      typeof body?.joinToken === 'string'
        ? body.joinToken.slice(0, 80)
        : undefined,
    );
  }

  @Get('menu/:qrToken/session')
  sessionState(
    @Param('qrToken') qrToken: string,
    @Headers('x-table-session') sessionToken?: string,
  ) {
    return this.publicMenuService.sessionState(qrToken, sessionToken);
  }

  @Get('menu/:qrToken/status')
  getStatus(
    @Param('qrToken') qrToken: string,
    @Headers('x-table-session') sessionToken?: string,
    @Headers('x-order-token') orderToken?: string,
  ) {
    return this.publicMenuService.getStatus(qrToken, sessionToken, orderToken);
  }

  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Post('menu/:qrToken/request')
  @UsePipes(new ZodValidationPipe(publicRequestSchema))
  createRequest(
    @Param('qrToken') qrToken: string,
    @Body() body: unknown,
    @Headers('x-table-session') sessionToken?: string,
    @Headers('x-table-access') accessToken?: string,
  ) {
    return this.publicMenuService.createRequest(
      qrToken,
      (body as { type: 'WAITER' | 'BILL' }).type,
      sessionToken,
      accessToken,
    );
  }
}
