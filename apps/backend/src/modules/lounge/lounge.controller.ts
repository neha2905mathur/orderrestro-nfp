import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { LoungeService } from './lounge.service';

@ApiTags('lounge')
@Controller('v1/lounge')
export class LoungeController {
  constructor(
    private readonly lounge: LoungeService,
    private readonly access: BranchAccessService,
  ) {}

  @Get()
  @Auth('lounge.manage')
  async state(@CurrentUser() user: { restaurantId: string }, @Query('branchId') branchId: string) {
    await this.access.assertAccess(user.restaurantId, branchId);
    return this.lounge.state(branchId);
  }

  @Post('toggle')
  @Auth('lounge.manage')
  async toggle(@CurrentUser() user: { restaurantId: string }, @Query('branchId') branchId: string, @Body() body: { enabled?: boolean }) {
    await this.access.assertAccess(user.restaurantId, branchId);
    return this.lounge.setEnabled(branchId, !!body?.enabled);
  }

  @Post(':sessionId/mute')
  @Auth('lounge.manage')
  mute(@Param('sessionId') sessionId: string, @Body() body: { muted?: boolean }) {
    return this.lounge.setMuted(sessionId, body?.muted !== false);
  }
}

// Customer side - deliberately unauthenticated like the public menu: guests
// join with their table's QR token, which only exists on the printed QR.
@ApiTags('public')
@Controller('v1/public/lounge')
export class PublicLoungeController {
  constructor(private readonly lounge: LoungeService) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('join')
  join(@Body() body: { qrToken?: string; nick?: string }) {
    return this.lounge.join(body?.qrToken ?? '', body?.nick ?? '');
  }

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('feed')
  feed(@Query('sessionId') sessionId: string) {
    return this.lounge.feed(sessionId ?? '');
  }

  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @Post('messages')
  post(@Body() body: { sessionId?: string; text?: string }) {
    return this.lounge.postMessage(body?.sessionId ?? '', body?.text ?? '');
  }

  @Post('leave')
  leave(@Body() body: { sessionId?: string }) {
    return this.lounge.leave(body?.sessionId ?? '');
  }
}
