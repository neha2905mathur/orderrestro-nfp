import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { SessionUser } from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { dataUriImageUploadOptions, toDataUri } from '../../common/upload/data-uri-upload';
import { StockPurchasesService, type StockPurchaseInput } from './stock-purchases.service';

@ApiTags('inventory')
@Controller('v1/inventory/stock-purchases')
export class StockPurchasesController {
  constructor(
    private readonly purchases: StockPurchasesService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  @Auth('inventory.manage')
  @Get()
  async list(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.purchases.list(branchId);
  }

  @Auth('inventory.manage')
  @Post()
  async create(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Body() body: StockPurchaseInput,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.purchases.create(branchId, user.id, body);
  }

  // The bill photo comes back as a data URI (free hosting keeps no disk), so the
  // form uploads it first and sends the result with the purchase.
  @Auth('inventory.manage')
  @Post('upload-bill')
  @UseInterceptors(FileInterceptor('file', dataUriImageUploadOptions))
  uploadBill(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file uploaded');
    return { url: toDataUri(file) };
  }

  @Auth('inventory.manage')
  @Get(':id/bill')
  async bill(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.purchases.getBill(branchId, id);
  }

  @Auth('inventory.manage')
  @Delete(':id')
  async remove(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.purchases.remove(branchId, id);
  }
}
