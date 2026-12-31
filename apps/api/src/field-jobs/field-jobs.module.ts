import { TrackerPushService } from '../notifier/tracker-push.service';
import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { MailerService } from '../auth/mailer.service';
import { LiveModule } from '../live/live.module';
import { MobileTrackerModule } from '../mobile-tracker/mobile-tracker.module';
import { TemplatesModule } from '../templates/templates.module';
import { ExpenseClaimsController, FieldExpensesController, FieldExpensesTrackerController } from './field-expenses.controller';
import { FieldExpensesService } from './field-expenses.service';
import { FieldJobsController, FieldJobsTrackerController, PublicFieldJobsController } from './field-jobs.controller';
import { FieldJobsService } from './field-jobs.service';

@Module({
  imports: [AttendanceModule, LiveModule, MobileTrackerModule, TemplatesModule],
  // Expenses first: 'jobs/expenses' must be matched before 'jobs/:id'.
  controllers: [ExpenseClaimsController, FieldExpensesController, FieldExpensesTrackerController, FieldJobsController, FieldJobsTrackerController, PublicFieldJobsController],
  providers: [FieldJobsService, FieldExpensesService, MailerService, TrackerPushService],
  exports: [FieldJobsService, FieldExpensesService],
})
export class FieldJobsModule {}
