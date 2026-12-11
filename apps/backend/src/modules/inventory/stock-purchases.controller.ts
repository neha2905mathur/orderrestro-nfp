import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { SessionUser } from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { BranchAccessService } from '../../common/services/branch-access.service';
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
