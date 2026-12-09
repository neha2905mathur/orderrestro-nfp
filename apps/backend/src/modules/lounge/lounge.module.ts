import { Module } from '@nestjs/common';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { LoungeController, PublicLoungeController } from './lounge.controller';
import { LoungeService } from './lounge.service';

@Module({
  controllers: [LoungeController, PublicLoungeController],
  providers: [LoungeService, BranchAccessService],
  exports: [LoungeService],
})
export class LoungeModule {}
