import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { WebPushService } from './web-push.service';

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({
    p256dh: z.string().min(20).max(200),
    auth: z.string().min(8).max(100),
  }),
});

const unsubscribeSchema = z.object({ endpoint: z.string().max(2048) });

/** Browser push subscription for the staff dashboard (background notifications). */
@ApiTags('push')
@Controller('v1/push/web')
export class WebPushController {
  constructor(private readonly webPush: WebPushService) {}

  /** Public: the browser needs the VAPID public key before subscribing. */
  @Get('config')
  config() {
    return { enabled: this.webPush.enabled, publicKey: this.webPush.publicKey };
  }

  @UseGuards(JwtAuthGuard)
  @Post('subscribe')
  @HttpCode(200)
  @UsePipes(new ZodValidationPipe(subscribeSchema))
  async subscribe(
    @CurrentUser() user: { id: string },
    @Body() body: z.infer<typeof subscribeSchema>,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.webPush.subscribe(user.id, {
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      userAgent,
    });
    return { ok: true, devices: await this.webPush.countForUser(user.id) };
  }

  @UseGuards(JwtAuthGuard)
  @Post('unsubscribe')
  @HttpCode(200)
  @UsePipes(new ZodValidationPipe(unsubscribeSchema))
  async unsubscribe(@Body() body: z.infer<typeof unsubscribeSchema>) {
    await this.webPush.unsubscribe(body.endpoint);
    return { ok: true };
  }

  /** Sends one real push to this user's subscribed browsers. */
  @UseGuards(JwtAuthGuard)
  @Post('test')
  @HttpCode(200)
  async test(@CurrentUser() user: { id: string }) {
    const result = await this.webPush.sendToUsersNow([user.id], {
      title: 'Anshul Software',
      body: 'Notifications are on. You will get an alert here when a new order arrives.',
      path: '/dashboard',
      tag: 'anshul-software-test',
    });
    return { ok: true, ...result };
  }
}
