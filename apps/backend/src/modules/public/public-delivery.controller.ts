import { Controller, Get, Param, Post, Query, Body, UsePipes } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { publicDeliveryOrderSchema, type PublicDeliveryOrderDto } from '@nodedr-restaurant/types';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PublicDeliveryService } from './public-delivery.service';

// Deliberately unauthenticated — this is the customer-facing delivery menu
// ("Neha Food Point" reached from the GharTak card). It can read the menu,
// ask for a pincode quote and place one DELIVERY order at a time; it can never
// read an order back, list orders or touch staff data.
@ApiTags('public')
@Controller('v1/public/delivery')
export class PublicDeliveryController {
  constructor(private readonly delivery: PublicDeliveryService) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('menu')
  getMenu() {
    return this.delivery.getMenu();
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('quote')
  quote(@Query('pincode') pincode: string) {
    return this.delivery.quote(pincode ?? '');
  }

  // The guest's own order state (accepted / waiting / declined). Readable only
  // with the unguessable key their page made for that order.
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('order/:id')
  orderStatus(@Param('id') id: string, @Query('key') key: string) {
    return this.delivery.orderStatus(id, key ?? '');
  }

  // Tighter than the app-wide default (300/min): unauthenticated and it
  // creates real kitchen tickets, so it is an attractive abuse target.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('order')
  @UsePipes(new ZodValidationPipe(publicDeliveryOrderSchema))
  createOrder(@Body() body: unknown) {
    return this.delivery.createOrder(body as PublicDeliveryOrderDto);
  }

  // Starts the guest's online payment once the shop has accepted. Needs the
  // order's own key; the amount is always the server's bill.
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @Post('order/:id/pay-online')
  payOnline(
    @Param('id') id: string,
    @Body() body: { key?: string; origin?: string },
  ) {
    return this.delivery.payOnline(
      id,
      typeof body?.key === 'string' ? body.key : '',
      typeof body?.origin === 'string' ? body.origin : undefined,
    );
  }
}
