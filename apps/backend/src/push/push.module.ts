import { Global, Module } from '@nestjs/common';
import { DevicesController } from './devices.controller';
import { PushService } from './push.service';
import { WebPushController } from './web-push.controller';
import { WebPushService } from './web-push.service';

@Global()
@Module({
  controllers: [DevicesController, WebPushController],
  providers: [PushService, WebPushService],
  exports: [PushService, WebPushService],
})
export class PushModule {}
