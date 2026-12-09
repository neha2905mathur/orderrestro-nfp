import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { GamesService } from './games.service';

// Public guest endpoints — like the lounge, guests join with their table's QR
// token, which only exists on the printed QR.
@ApiTags('public')
@Controller('v1/public/games')
export class GamesController {
  constructor(private readonly games: GamesService) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('rooms')
  create(@Body() body: { qrToken?: string; nick?: string; game?: string }) {
    return this.games.create(body?.qrToken ?? '', body?.nick ?? '', body?.game ?? '');
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('rooms/join')
  join(@Body() body: { qrToken?: string; nick?: string; code?: string }) {
    return this.games.join(body?.qrToken ?? '', body?.nick ?? '', body?.code ?? '');
  }

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('rooms/:code')
  poll(@Param('code') code: string, @Query('playerId') playerId: string) {
    return this.games.poll(code, playerId ?? '');
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('rooms/:code/move')
  move(@Param('code') code: string, @Body() body: { playerId?: string; move?: any }) {
    return this.games.move(code, body?.playerId ?? '', body?.move ?? {});
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('rooms/:code/rematch')
  rematch(@Param('code') code: string, @Body() body: { playerId?: string }) {
    return this.games.rematch(code, body?.playerId ?? '');
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('rooms/:code/leave')
  leave(@Param('code') code: string, @Body() body: { playerId?: string }) {
    return this.games.leave(code, body?.playerId ?? '');
  }
}
