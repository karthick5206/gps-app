import { TrackerPushService } from '../notifier/tracker-push.service';
import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceRequestsController } from './attendance-requests.controller';
import { AttendanceRequestsService } from './attendance-requests.service';
import { AttendanceService } from './attendance.service';
import { StaffNoticesController } from './staff-notices.controller';
import { StaffNoticesService } from './staff-notices.service';

@Module({
  controllers: [AttendanceController, AttendanceRequestsController, StaffNoticesController],
  providers: [AttendanceService, AttendanceRequestsService, StaffNoticesService, TrackerPushService],
  exports: [AttendanceService, AttendanceRequestsService, StaffNoticesService],
})
export class AttendanceModule {}
