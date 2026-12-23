import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { MobileTrackerModule } from '../mobile-tracker/mobile-tracker.module';
import { AccountDeletionController, PurgeController, TrackerAccountDeletionController } from './purge.controller';
import { PurgeService } from './purge.service';

@Module({
  imports: [MobileTrackerModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }])],
  controllers: [PurgeController, AccountDeletionController, TrackerAccountDeletionController],
  providers: [PurgeService],
})
export class PurgeModule {}
