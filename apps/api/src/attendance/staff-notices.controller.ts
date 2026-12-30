import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { NOTICE_AUDIENCES, NOTICE_BODY_MAX, NOTICE_TITLE_MAX, type CompanyHolidayDto, type NoticeAudience, type StaffNoticeDto, type StaffNoticeSeenDto } from '@veetracer/shared';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { AuthContext } from '../access/auth-context';
import { Auth, RequirePermission } from '../access/decorators';
import { AttendanceService } from './attendance.service';
import { StaffNoticesService } from './staff-notices.service';

class NoticeBodyDto {
  @IsString() @MaxLength(NOTICE_TITLE_MAX) title!: string;
  @IsString() @MaxLength(NOTICE_BODY_MAX) body!: string;
  @IsOptional() @IsBoolean() important?: boolean;
  @IsOptional() @IsBoolean() mustRead?: boolean;
  @IsIn(NOTICE_AUDIENCES) audience!: NoticeAudience;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) branchIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) objectIds?: string[];
  @IsOptional() @IsString() startsAt?: string | null;
  @IsOptional() @IsString() endsAt?: string | null;
}

class HolidayBody {
  @IsString() day!: string;
  @IsString() @MaxLength(60) name!: string;
  @IsOptional() @IsUUID() branchId?: string | null;
}

class YearQuery {
  @IsOptional() @IsString() year?: string;
}

/** Staff notices (Tracker app) and company holidays, under Staff attendance. */
@Controller('attendance')
export class StaffNoticesController {
  constructor(
    private readonly notices: StaffNoticesService,
    private readonly attendance: AttendanceService,
  ) {}

  @Get('notices') @RequirePermission('attendance', 'view')
  list(@Auth() ctx: AuthContext): Promise<StaffNoticeDto[]> {
    return this.notices.list(ctx);
  }

  @Post('notices') @RequirePermission('attendance', 'edit')
  create(@Auth() ctx: AuthContext, @Body() body: NoticeBodyDto): Promise<StaffNoticeDto> {
    return this.notices.create(ctx, body);
  }

  @Put('notices/:id') @RequirePermission('attendance', 'edit')
  update(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: NoticeBodyDto): Promise<StaffNoticeDto> {
    return this.notices.update(ctx, id, body);
  }

  @Delete('notices/:id') @RequirePermission('attendance', 'edit')
  remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.notices.remove(ctx, id);
  }

  @Post('notices/:id/remind') @RequirePermission('attendance', 'edit')
  remind(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notices.remind(ctx, id);
  }

  @Get('notices/:id/seen') @RequirePermission('attendance', 'view')
  seen(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<StaffNoticeSeenDto> {
    return this.notices.seenBy(ctx, id);
  }

  @Get('holidays') @RequirePermission('attendance', 'view')
  holidays(@Auth() ctx: AuthContext, @Query() q: YearQuery): Promise<CompanyHolidayDto[]> {
    return this.attendance.holidays(ctx, q.year);
  }

  @Post('holidays') @RequirePermission('attendance', 'edit')
  addHoliday(@Auth() ctx: AuthContext, @Body() body: HolidayBody): Promise<CompanyHolidayDto> {
    return this.attendance.addHoliday(ctx, body);
  }

  @Delete('holidays/:id') @RequirePermission('attendance', 'edit')
  removeHoliday(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.attendance.removeHoliday(ctx, id);
  }
}
