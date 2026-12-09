import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { SessionUser } from '@nodedr-restaurant/types';
import { z } from 'zod';
import {
  assertValidImageSignature,
  imageUploadOptions,
} from '../../common/upload/image-upload.config';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { RatingsService } from './ratings.service';

const submitSchema = z.object({
  token: z.string().min(20).max(300),
  stars: z.number().int().min(1).max(5),
  comment: z.string().max(2000).optional(),
  photoUrl: z.string().max(300).optional(),
  menuItemId: z.string().max(40).optional(),
});

@ApiTags('ratings')
@Controller('v1')
export class RatingsController {
  constructor(
    private readonly ratings: RatingsService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  // Public, but useless without a token that was issued for a paid order by the server.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('public/ratings/status')
  status(@Query('token') token: string) {
    return this.ratings.status(token);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('public/ratings')
  submit(
    @Body(new ZodValidationPipe(submitSchema))
    body: z.infer<typeof submitSchema>,
  ) {
    return this.ratings.submit(body.token, body.stars, body.comment, {
      photoUrl: body.photoUrl,
      menuItemId: body.menuItemId,
    });
  }

  // The guest's own dish photo, uploaded while rating. Same token rules as
  // the rating itself, so a random visitor cannot push files here.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('public/ratings/upload-photo')
  @UseInterceptors(FileInterceptor('file', imageUploadOptions))
  async uploadPhoto(
    @Body('token') token: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    await this.ratings.assertCanRate(token ?? '');
    assertValidImageSignature(file.path);
    return { url: `/api/uploads/${file.filename}` };
  }

  @Auth('ratings.view')
  @Get('ratings')
  async list(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    const d = (v?: string) =>
      v && !Number.isNaN(new Date(v).getTime()) ? new Date(v) : undefined;
    return this.ratings.list(branchId, { from: d(from), to: d(to) });
  }
}
