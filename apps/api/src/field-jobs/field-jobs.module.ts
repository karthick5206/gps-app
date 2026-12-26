import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { MailerService } from '../auth/mailer.service';
import { LiveModule } from '../live/live.module';
import { MobileTrackerModule } from '../mobile-tracker/mobile-tracker.module';
import { TemplatesModule } from '../templates/templates.module';
import { FieldJobsController, FieldJobsTrackerController, PublicFieldJobsController } from './field-jobs.controller';
import { FieldJobsService } from './field-jobs.service';

@Module({
  imports: [AttendanceModule, LiveModule, MobileTrackerModule, TemplatesModule],
  controllers: [FieldJobsController, FieldJobsTrackerController, PublicFieldJobsController],
  providers: [FieldJobsService, MailerService],
  exports: [FieldJobsService],
})
export class FieldJobsModule {}
