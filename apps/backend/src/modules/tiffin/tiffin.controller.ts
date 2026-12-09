import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { TiffinService } from './tiffin.service';

@Controller('v1/tiffin')
export class TiffinController {
  constructor(
    private readonly tiffin: TiffinService,
    private readonly access: BranchAccessService,
  ) {}

  @Get()
  @Auth('tiffin.manage')
  list(@Query('branchId') branchId: string, @Query('date') date?: string) {
    return this.tiffin.list(branchId, date);
  }

  @Post()
  @Auth('tiffin.manage')
  async create(@CurrentUser() user: { restaurantId: string }, @Query('branchId') branchId: string, @Body() body: any) {
    await this.access.assertAccess(user.restaurantId, branchId);
    return this.tiffin.create(branchId, body);
  }

  @Patch(':id')
  @Auth('tiffin.manage')
  update(@Param('id') id: string, @Body() body: any) {
    return this.tiffin.update(id, body);
  }

  @Post(':id/tick')
  @Auth('tiffin.manage')
  tick(@Param('id') id: string, @Body() body: any) {
    return this.tiffin.tick(id, body ?? {});
  }

  @Get(':id/bill')
  @Auth('tiffin.manage')
  bill(@Param('id') id: string, @Query('month') month?: string) {
    return this.tiffin.bill(id, month);
  }
}
