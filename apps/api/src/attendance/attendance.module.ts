import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceRequestsController } from './attendance-requests.controller';
import { AttendanceRequestsService } from './attendance-requests.service';
import { AttendanceService } from './attendance.service';

@Module({
  controllers: [AttendanceController, AttendanceRequestsController],
  providers: [AttendanceService, AttendanceRequestsService],
  exports: [AttendanceService, AttendanceRequestsService],
})
export class AttendanceModule {}
