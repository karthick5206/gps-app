import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { ATTENDANCE_MODES, ATTENDANCE_OVERRIDES, CHECK_IN_PROOFS, EARLY_WORK_RULES, type AttendanceMode, type EarlyWorkRule, type CheckInProof, type AttendanceDayDto, type AttendanceFix, type AttendanceOverride, type AttendanceRowDto, type AttendanceSettingsDto, type OutingKind, IDENTITY_CHECKS, type IdentityCheck, FACE_ACTIONS, type FaceAction, PLACE_PROOFS, type PlaceProof, OFFSITE_CHECK_INS, type OffsiteCheckIn } from '@veetracer/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { AuthContext } from '../access/auth-context';
import { Auth, RequirePermission } from '../access/decorators';
import { csvFile } from '../common/csv';
import { AttendanceService } from './attendance.service';

class ShiftBody {
  @IsString() @MaxLength(100) id!: string;
  @IsString() @MaxLength(100) name!: string;
  @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) days!: number[];
  @IsInt() @Min(0) @Max(1439) startMin!: number;
  @IsInt() @Min(0) @Max(1439) endMin!: number;
  @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) branchIds!: string[];
  @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) objectIds!: string[];
  @IsOptional() @IsInt() @Min(0) @Max(180) breakMin?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(480) travelMaxMin?: number | null;
}

class LeaveTypeBody {
  @IsString() @MaxLength(40) id!: string;
  @IsString() @MaxLength(40) name!: string;
  @IsString() @MaxLength(8) code!: string;
  @IsOptional() @IsNumber() @Min(0) @Max(366) daysPerYear!: number | null;
  @IsBoolean() paid!: boolean;
  @IsBoolean() halfDayAllowed!: boolean;
  @IsBoolean() active!: boolean;
}

class RequestPolicyBody {
  @IsBoolean() leaveOn!: boolean;
  @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => LeaveTypeBody) leaveTypes!: LeaveTypeBody[];
  @IsInt() @Min(1) @Max(12) leaveYearStartMonth!: number;
  @IsBoolean() wfhOn!: boolean;
  @IsInt() @Min(0) @Max(31) wfhMaxPerMonth!: number;
  @IsBoolean() permissionOn!: boolean;
  @IsInt() @Min(0) @Max(31) permissionMaxPerMonth!: number;
  @IsInt() @Min(15) @Max(480) permissionMaxMin!: number;
  @IsInt() @Min(0) @Max(31) backDays!: number;
  @IsOptional() @IsBoolean() onDutyOn?: boolean;
  @IsOptional() @IsBoolean() tourOn?: boolean;
  @IsOptional() @IsBoolean() correctionOn?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(31) correctionMaxPerMonth?: number;
}

class SettingsBody {
  @IsBoolean() enabled!: boolean;
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) geofenceIds!: string[];
  @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) objectIds!: string[];
  @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) days!: number[];
  @IsInt() @Min(0) @Max(1439) startMin!: number;
  @IsInt() @Min(0) @Max(1439) endMin!: number;
  @IsInt() @Min(0) @Max(180) graceMin!: number;
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ShiftBody) shifts!: ShiftBody[];
  @IsInt() @Min(0) @Max(60) shortExitMin!: number;
  @IsInt() @Min(15) @Max(240) noSignalMin!: number;
  @IsInt() @Min(0) @Max(1440) halfDayMin!: number;
  @IsInt() @Min(0) @Max(1440) fullDayMin!: number;
  @IsInt() @Min(0) @Max(720) outReminderMin!: number;
  @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) anyBranchObjectIds!: string[];
  @IsBoolean() selfieRequired!: boolean;
  @IsOptional() @IsIn(CHECK_IN_PROOFS) checkInProof?: CheckInProof;
  @IsOptional() @IsBoolean() otherBranchSites?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(480) travelMaxMin?: number;
  @IsOptional() @IsInt() @Min(0) @Max(180) breakMin?: number;
  @IsOptional() @IsInt() @Min(0) @Max(240) overtimeMinMin?: number;
  @IsOptional() @IsBoolean() overtimeOn?: boolean;
  @IsOptional() @IsBoolean() trackWorkHoursOnly?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(240) workHoursMarginMin?: number;
  @IsOptional() @ValidateNested() @Type(() => RequestPolicyBody) requests?: RequestPolicyBody;
  @IsOptional() @IsBoolean() checkInButtons?: boolean;
  @IsOptional() @IsIn(EARLY_WORK_RULES) earlyWork?: EarlyWorkRule;
  @IsOptional() @IsInt() @Min(0) @Max(120) earlyGraceMin?: number;
  @IsOptional() @IsIn(ATTENDANCE_MODES) attendanceMode?: AttendanceMode;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ModeOverrideBody) modeOverrides?: ModeOverrideBody[];
  @IsOptional() @IsInt() @Min(0) @Max(240) checkInOpensMin?: number | null;
  @IsOptional() @IsBoolean() overtimeApproval?: boolean;
  @IsOptional() @IsIn(IDENTITY_CHECKS) identityCheck?: IdentityCheck;
  @IsOptional() @IsIn(FACE_ACTIONS) faceAction?: FaceAction;
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(PLACE_PROOFS, { each: true }) placeProof?: PlaceProof[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => OfficeWifiBody) officeWifi?: OfficeWifiBody[];
  @IsOptional() @IsIn(OFFSITE_CHECK_INS) offsiteCheckIn?: OffsiteCheckIn;
}

class PunchDecisionBody {
  @IsBoolean() approve!: boolean;
}

class QrQuery {
  @IsOptional() @IsUUID() branchId?: string;
}

class OfficeWifiBody {
  @IsString() @MaxLength(64) name!: string;
  @IsOptional() @IsUUID() branchId?: string | null;
}

class ModeOverrideBody {
  @IsIn(ATTENDANCE_MODES) mode!: AttendanceMode;
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) branchIds!: string[];
  @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) objectIds!: string[];
}

class SelfieQuery {
  @IsUUID() objectId!: string;
  @IsString() day!: string;
}

class DayQuery {
  @IsOptional() @IsString() day?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

class SheetQuery {
  @IsString() from!: string;
  @IsString() to!: string;
  @IsOptional() @IsUUID() branchId?: string;
  /** One person (Employee insights): the range may then cover up to 366 days. */
  @IsOptional() @IsUUID() objectId?: string;
  @IsOptional() @IsIn(['json', 'csv']) format?: 'json' | 'csv';
}

class OutingBody {
  @IsUUID() objectId!: string;
  @IsISO8601() leftAt!: string;
  @IsIn(['UNEXPLAINED', 'OFFICIAL', 'PERSONAL']) kind!: OutingKind;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

class CorrectionBody {
  @IsUUID() objectId!: string;
  @IsString() day!: string;
  @IsOptional() @IsIn(ATTENDANCE_OVERRIDES) status!: AttendanceOverride | null;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : '');
const hours = (min: number) => (min / 60).toFixed(2);
const place = (f: AttendanceFix | null) => (f ? `${f.lat.toFixed(6)}, ${f.lng.toFixed(6)}` : '');
const metres = (f: AttendanceFix | null) => (f?.accuracyM === null || f?.accuracyM === undefined ? '' : Math.round(f.accuracyM));
const statusOf = (r: AttendanceRowDto) => (r.leave && !r.leave.half && r.status === 'DAY_OFF' ? 'LEAVE' : r.halfDay ? 'HALF_DAY' : r.status);

/** Staff attendance: settings, today's board, decisions on time outside, timesheet (JSON / CSV). */
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('settings') @RequirePermission('attendance', 'view')
  settings(@Auth() ctx: AuthContext): Promise<AttendanceSettingsDto> {
    return this.attendance.settings(ctx.companyId);
  }

  @Put('settings') @RequirePermission('attendance', 'edit')
  save(@Auth() ctx: AuthContext, @Body() body: SettingsBody): Promise<AttendanceSettingsDto> {
    return this.attendance.saveSettings(ctx, body);
  }

  @Put('outing') @RequirePermission('attendance', 'edit')
  outing(@Auth() ctx: AuthContext, @Body() body: OutingBody): Promise<AttendanceRowDto> {
    return this.attendance.decideOuting(ctx, body);
  }

  /** Approve (counted) or reject (not counted) a Check In away from the work site. */
  @Post('punches/:id/decision') @HttpCode(200) @RequirePermission('attendance', 'edit')
  decidePunch(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: PunchDecisionBody): Promise<AttendanceRowDto> {
    return this.attendance.decidePunch(ctx, id, body.approve);
  }

  /** The rotating Check In QR code for the office screen. */
  @Get('qr') @RequirePermission('attendance', 'edit')
  qr(@Auth() ctx: AuthContext, @Query() q: QrQuery) {
    return this.attendance.qrCode(ctx, q.branchId);
  }

  /** The face photo taken at a Check In / Out. */
  @Get('punches/:id/photo') @RequirePermission('attendance', 'view')
  punchPhoto(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return this.attendance.punchPhoto(ctx, id);
  }

  @Put('correction') @RequirePermission('attendance', 'edit')
  correction(@Auth() ctx: AuthContext, @Body() body: CorrectionBody): Promise<AttendanceRowDto> {
    return this.attendance.correctDay(ctx, { ...body, status: body.status ?? null });
  }

  @Get() @RequirePermission('attendance', 'view')
  day(@Auth() ctx: AuthContext, @Query() q: DayQuery): Promise<AttendanceDayDto> {
    return this.attendance.day(ctx, q.day, q.branchId);
  }

  @Get('selfie') @RequirePermission('attendance', 'view')
  selfie(@Auth() ctx: AuthContext, @Query() q: SelfieQuery): Promise<StreamableFile> {
    return this.attendance.selfie(ctx, q.objectId, q.day);
  }

  @Get('video') @RequirePermission('attendance', 'view')
  video(@Auth() ctx: AuthContext, @Query() q: SelfieQuery): Promise<StreamableFile> {
    return this.attendance.video(ctx, q.objectId, q.day);
  }

  @Get('timesheet') @RequirePermission('attendance', 'view')
  async timesheet(@Auth() ctx: AuthContext, @Query() q: SheetQuery): Promise<AttendanceRowDto[] | StreamableFile> {
    const rows = await this.attendance.timesheet(ctx, q.from, q.to, q.branchId, Date.now(), q.objectId);
    if (q.format !== 'csv') return rows;
    return csvFile('timesheet', rows, [
      { header: 'Date', value: (r) => r.day },
      { header: 'Staff', value: (r) => r.name },
      { header: 'Branch', value: (r) => r.branch ?? '' },
      { header: 'Shift', value: (r) => r.shift },
      { header: 'Status', value: statusOf },
      { header: 'First in', value: (r) => time(r.firstIn) },
      { header: 'Last out', value: (r) => time(r.lastOut) },
      { header: 'Hours worked', value: (r) => hours(r.workedMin) },
      { header: 'Hours on site', value: (r) => hours(r.onSiteMin) },
      { header: 'Hours official duty', value: (r) => hours(r.officialMin) },
      { header: 'Hours personal', value: (r) => hours(r.personalMin) },
      { header: 'Hours unexplained', value: (r) => hours(r.unexplainedMin) },
      { header: 'Hours no signal', value: (r) => hours(r.noSignalMin) },
      { header: 'Late (min)', value: (r) => r.lateMin || '' },
      { header: 'Early leave (min)', value: (r) => r.earlyMin || '' },
      { header: 'Overtime (min)', value: (r) => r.overtimeMin || '' },
      { header: 'Leave', value: (r) => (r.leave ? `${r.leave.name}${r.leave.half ? (r.leave.half === 'FIRST' ? ' (first half)' : ' (second half)') : ''}${r.leave.paid ? '' : ' - unpaid'}` : '') },
      { header: 'Work from home', value: (r) => (r.wfh ? 'Yes' : '') },
      { header: 'Permission (min)', value: (r) => r.permissionMin || '' },
      { header: 'Site', value: (r) => r.site ?? '' },
      { header: 'First in location', value: (r) => place(r.inFix) },
      { header: 'First in accuracy (m)', value: (r) => metres(r.inFix) },
      { header: 'Last out location', value: (r) => place(r.outFix) },
      { header: 'Last out accuracy (m)', value: (r) => metres(r.outFix) },
      { header: 'Selfie', value: (r) => (r.selfieAt ? time(r.selfieAt) : r.selfieMissing ? 'Missing' : '') },
      { header: 'Video', value: (r) => (r.videoAt ? time(r.videoAt) : r.videoMissing ? 'Missing' : '') },
      { header: 'Corrected', value: (r) => (r.corrected ? `Yes${r.correctionNote ? `: ${r.correctionNote}` : ''}` : '') },
    ]);
  }
}
