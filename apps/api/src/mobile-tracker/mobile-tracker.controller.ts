import { Body, Controller, Delete, Put, Get, Headers, HttpCode, Logger, Param, ParseUUIDPipe, Patch, Post, Query, StreamableFile, UseGuards, UploadedFile, UseInterceptors } from '@nestjs/common';
import { OBJECT_PHOTO_MAX_BYTES } from '@veetracer/shared';
import { parsePhotoSize } from '../object-photos/object-photo-access';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthContext } from '../access/auth-context';
import { Auth, Public, RequirePermission } from '../access/decorators';
import { TrackerPunchBody, TrackerCheckinBody, TrackerVisitBody, TrackerOutingBody, TrackerActivationEmailBody, TrackerDiagnosticsBody, TrackerLookupBody, TrackerPositionsBody, TrackerRequestCodeBody, TrackerRequiredBody, TrackerRestoreBody, TrackerVerifyBody } from './mobile-tracker.dto';
import { MobileTrackerService } from './mobile-tracker.service';
import { TrackerPushService } from '../notifier/tracker-push.service';
import { IsOptional as IsOptionalPush, IsString as IsStringPush, MaxLength as MaxLengthPush } from 'class-validator';

class TrackerPushTokenBody {
  @IsOptionalPush() @IsStringPush() @MaxLengthPush(300) token?: string | null;
}
import { RequestCreateBody } from '../attendance/attendance-requests.controller';

/** VeeTrax Tracker app (docs/mobile-tracker/API.md): activation by OTP and position upload with the phone's token. */
@Controller('tracker/v1')
@UseGuards(ThrottlerGuard)
export class MobileTrackerController {
  private readonly logger = new Logger('MobileTracker');

  constructor(
    private readonly service: MobileTrackerService,
    private readonly push: TrackerPushService,
  ) {}

  /** The phone's Expo push token (null = turn push off for this phone). */
  @Public() @Post('push-token') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async pushToken(@Headers('authorization') authorization: string | undefined, @Body() body: TrackerPushTokenBody) {
    await this.push.saveToken(await this.service.deviceOf(authorization), body.token ?? null);
    return { ok: true };
  }

  @Public() @Post('activate/request') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 5 } })
  request(@Body() body: TrackerRequestCodeBody) {
    return this.service.requestCode(body.mobile, body.email, body.name);
  }

  @Public() @Post('activate/lookup') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  lookup(@Body() body: TrackerLookupBody) {
    return this.service.lookup(body.mobile, body.installId);
  }

  @Public() @Post('activate/restore') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 5 } })
  restore(@Body() body: TrackerRestoreBody) {
    return this.service.restore(body);
  }

  @Public() @Post('activate/verify') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  verify(@Body() body: TrackerVerifyBody) {
    return this.service.verify(body);
  }

  @Public() @Post('signout') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 5 } })
  signOut(@Headers('authorization') authorization?: string) {
    return this.service.signOut(authorization);
  }

  @Public() @SkipThrottle() @Get('me')
  me(@Headers('authorization') authorization?: string, @Headers('x-app-version') appVersion?: string) {
    return this.service.me(authorization, appVersion);
  }

  @Public() @SkipThrottle() @Post('positions') @HttpCode(200)
  positions(@Headers('authorization') authorization: string | undefined, @Body() body: TrackerPositionsBody) {
    return this.service.upload(authorization, body.positions, body.health);
  }

  /** Attendance of the person this phone tracks: what to show, the employee's answers, the check-in selfie. */
  @Public() @Get('attendance') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  attendance(@Headers('authorization') authorization?: string) {
    return this.service.attendanceStatus(authorization);
  }

  /** The employee's own month for the Tracker calendar (?month=YYYY-MM, this month or the 3 before). */
  @Public() @Get('attendance/month') @Throttle({ default: { ttl: 60_000, limit: 20 } })
  attendanceMonth(@Headers('authorization') authorization?: string, @Query('month') month?: string) {
    return this.service.attendanceMonth(authorization, month);
  }

  /** Visit log (visitLog add-on): today's (or ?day=) stops of 10 min or more, and the employee's outcome for one. */
  @Public() @Get('visits') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  visits(@Headers('authorization') authorization?: string, @Query('day') day?: string) {
    return this.service.visits(authorization, day);
  }

  @Public() @Put('visits') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  saveVisit(@Headers('authorization') authorization: string | undefined, @Body() body: TrackerVisitBody) {
    return this.service.saveVisit(authorization, body);
  }

  /** "I'm safe" / "Reached home" (safeCheckin add-on): an INFO alert to the account with the phone's last position. */
  @Public() @Post('checkin') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 5 } })
  checkin(@Headers('authorization') authorization: string | undefined, @Body() body: TrackerCheckinBody) {
    return this.service.safeCheckin(authorization, body.kind);
  }

  /** Leave / work from home / permission: the employee's requests and leave balance, a new request, taking one back. */
  @Public() @Get('attendance/requests') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  attendanceRequests(@Headers('authorization') authorization?: string) {
    return this.service.attendanceRequests(authorization);
  }

  @Public() @Post('attendance/requests') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  attendanceRequest(@Headers('authorization') authorization: string | undefined, @Body() body: RequestCreateBody) {
    return this.service.attendanceRequest(authorization, body);
  }

  @Public() @Post('attendance/requests/:id/cancel') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  attendanceRequestCancel(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.attendanceRequestCancel(authorization, id);
  }

  /** Check In / Check Out buttons (when the company has them on). */
  @Public() @Post('attendance/punch') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  attendancePunch(@Headers('authorization') authorization: string | undefined, @Body() body: TrackerPunchBody) {
    return this.service.attendancePunch(authorization, body);
  }

  @Public() @Get('attendance/holidays') @Throttle({ default: { ttl: 60_000, limit: 20 } })
  attendanceHolidays(@Headers('authorization') authorization?: string) {
    return this.service.attendanceHolidays(authorization);
  }

  /** My month as a PDF: a one-time link the app opens in the browser (no login in the URL itself). */
  @Public() @Get('attendance/month/pdf-link') @Throttle({ default: { ttl: 60_000, limit: 10 } })
  attendanceMonthPdfLink(@Headers('authorization') authorization?: string, @Query('month') month?: string) {
    return this.service.attendanceMonthPdfLink(authorization, month);
  }

  @Public() @Get('attendance/month.pdf') @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async attendanceMonthPdf(@Query('t') token?: string): Promise<StreamableFile> {
    const { file, name } = await this.service.attendanceMonthPdf(token ?? '');
    return new StreamableFile(file, { type: 'application/pdf', disposition: `inline; filename="${name}"` });
  }

  /** Notices from the company admin. */
  @Public() @Get('notices') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  notices(@Headers('authorization') authorization?: string) {
    return this.service.staffNoticeList(authorization);
  }

  @Public() @Post('notices/:id/seen') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 30 } })
  noticeSeen(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.staffNoticeSeen(authorization, id);
  }

  @Public() @Post('notices/:id/ack') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 30 } })
  noticeAck(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.staffNoticeAck(authorization, id);
  }

  @Public() @Put('attendance/outing') @Throttle({ default: { ttl: 60_000, limit: 20 } })
  attendanceOuting(@Headers('authorization') authorization: string | undefined, @Body() body: TrackerOutingBody) {
    return this.service.attendanceAnswer(authorization, body);
  }

  @Public() @Post('attendance/selfie') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024, files: 1 } }))
  attendanceSelfie(@Headers('authorization') authorization: string | undefined, @UploadedFile() file?: { buffer: Buffer; mimetype?: string }) {
    return this.service.attendanceSelfie(authorization, file);
  }

  @Public() @Post('attendance/video') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 30 * 1024 * 1024, files: 1 } }))
  attendanceVideo(@Headers('authorization') authorization: string | undefined, @UploadedFile() file?: { buffer: Buffer; mimetype?: string }) {
    return this.service.attendanceVideo(authorization, file);
  }

  /** Profile photo of the person this phone tracks: `{ objectId, photoVersion }` (null = none, 404 = not a person). */
  @Public() @Get('photo/state') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  photoState(@Headers('authorization') authorization?: string) {
    return this.service.photoState(authorization);
  }

  /** The photo itself (JPEG), `size=thumb` (64 px) or `full` (256 px). */
  @Public() @Get('photo') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  photo(@Headers('authorization') authorization: string | undefined, @Query('size') size?: string): Promise<StreamableFile> {
    return this.service.photoFile(authorization, parsePhotoSize(size));
  }

  /** Take / pick and upload: multipart `file`, JPEG / PNG / WebP up to 5 MB (re-encoded, EXIF incl. GPS dropped). */
  @Public() @Post('photo') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: OBJECT_PHOTO_MAX_BYTES, files: 1 } }))
  photoUpload(@Headers('authorization') authorization: string | undefined, @UploadedFile() file?: { buffer: Buffer; mimetype?: string }) {
    return this.service.photoUpload(authorization, file);
  }

  @Public() @Delete('photo') @Throttle({ default: { ttl: 60_000, limit: 5 } })
  photoRemove(@Headers('authorization') authorization?: string) {
    return this.service.photoRemove(authorization);
  }

  /** Crash reports from the app (stack traces only, no location or personal data). Logged for support. */
  @Public() @Post('diagnostics') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 3 } })
  diagnostics(@Body() body: TrackerDiagnosticsBody) {
    const head = `tracker crash: app ${body.appVersion ?? '?'} on ${body.device ?? body.platform ?? '?'}`;
    if (body.nativeCrash) this.logger.warn(`${head} [native]\n${body.nativeCrash}`);
    if (body.jsCrash) this.logger.warn(`${head} [js]\n${body.jsCrash}`);
    return { ok: true as const };
  }
}

/** Devices page: which phone tracks for a mobile-tracker device, its pending code, and stopping it. */
@Controller('devices')
export class MobileTrackerAdminController {
  constructor(private readonly service: MobileTrackerService) {}

  @Get(':id/mobile-tracker') @RequirePermission('devices', 'view')
  status(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.adminStatus(ctx, id);
  }

  @Patch(':id/mobile-tracker') @RequirePermission('devices', 'edit')
  setEmail(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: TrackerActivationEmailBody) {
    return this.service.adminSetActivationEmail(ctx, id, body.activationEmail?.trim() || null);
  }

  @Put(':id/mobile-tracker/required') @RequirePermission('devices', 'edit')
  setRequired(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: TrackerRequiredBody) {
    return this.service.adminSetRequired(ctx, id, body.required);
  }

  @Post(':id/mobile-tracker/revoke') @HttpCode(200) @RequirePermission('devices', 'edit')
  revoke(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.adminRevoke(ctx, id);
  }
}
