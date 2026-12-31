import { TrackerPushService } from '../notifier/tracker-push.service';
import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AttendanceModule } from '../attendance/attendance.module';
import { ObjectPhotosModule } from '../object-photos/object-photos.module';
import { MailerService } from '../auth/mailer.service';
import { MobileTrackerAdminController, MobileTrackerController } from './mobile-tracker.controller';
import { MobileTrackerService } from './mobile-tracker.service';
import { TrackerSelfService } from './self-service';
import { FamilyController } from './family.controller';
import { FamilyService } from './family.service';

@Module({
  imports: [AttendanceModule, ObjectPhotosModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }])],
  controllers: [MobileTrackerController, MobileTrackerAdminController, FamilyController],
  providers: [MobileTrackerService, TrackerSelfService, FamilyService, MailerService, TrackerPushService],
  exports: [MobileTrackerService],
})
export class MobileTrackerModule {}
