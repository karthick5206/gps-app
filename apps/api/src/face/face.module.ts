import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { MobileTrackerModule } from '../mobile-tracker/mobile-tracker.module';
import { FaceEngine } from './face-engine';
import { FaceController, FaceTrackerController } from './face.controller';
import { FaceService } from './face.service';

@Module({
  imports: [AttendanceModule, MobileTrackerModule],
  controllers: [FaceController, FaceTrackerController],
  providers: [FaceEngine, FaceService],
})
export class FaceModule {}
