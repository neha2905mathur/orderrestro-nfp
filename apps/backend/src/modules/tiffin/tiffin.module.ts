import { Module } from '@nestjs/common';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { TiffinController } from './tiffin.controller';
import { TiffinService } from './tiffin.service';

@Module({
  controllers: [TiffinController],
  providers: [TiffinService, BranchAccessService],
  exports: [TiffinService],
})
export class TiffinModule {}
