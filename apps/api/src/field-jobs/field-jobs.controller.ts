import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { JOB_FIELD_TYPES, JOB_NOTIFY_CHANNELS, JOB_NOTIFY_STEPS, JOB_PRIORITIES, JOB_STATUSES, PROOF_MODES, type JobFieldType, type JobPriority, type JobStatus, JOB_PLAN_EVERY, type JobPlanEvery } from '@veetracer/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { AuthContext } from '../access/auth-context';
import { Auth, Public, RequirePermission } from '../access/decorators';
import { MobileTrackerService } from '../mobile-tracker/mobile-tracker.service';
import { FieldJobsService } from './field-jobs.service';

class FieldDefBody {
  @IsString() @Matches(/^[a-z][a-z0-9_]{0,39}$/) id!: string;
  @IsString() @MaxLength(80) label!: string;
  @IsIn(JOB_FIELD_TYPES) type!: JobFieldType;
  @IsBoolean() required!: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(60, { each: true }) options?: string[];
}

class ProofBody {
  @IsOptional() @IsIn(PROOF_MODES) photo?: (typeof PROOF_MODES)[number];
  @IsOptional() @IsInt() @Min(1) @Max(10) minPhotos?: number;
  @IsOptional() @IsIn(PROOF_MODES) note?: (typeof PROOF_MODES)[number];
  @IsOptional() @IsIn(PROOF_MODES) signature?: (typeof PROOF_MODES)[number];
  @IsOptional() @IsIn(PROOF_MODES) customerOtp?: (typeof PROOF_MODES)[number];
  @IsOptional() @IsBoolean() mustBeOnSite?: boolean;
  @IsOptional() @IsIn(['BLOCK', 'FLAG', 'OFF']) placeCheck?: 'BLOCK' | 'FLAG' | 'OFF';
}

class PlanBody {
  @IsIn(JOB_PLAN_EVERY) every!: JobPlanEvery;
  @IsString() @MaxLength(10) startDay!: string;
  @IsOptional() @IsString() @MaxLength(10) endDay?: string | null;
  @IsOptional() @IsString() @MaxLength(120) name?: string | null;
}

class PlanUpdateBody {
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() @MaxLength(10) endDay?: string | null;
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsString() @MaxLength(120) name?: string | null;
}

class NotifyBody {
  @IsOptional() @IsArray() @IsIn(JOB_NOTIFY_CHANNELS, { each: true }) channels?: (typeof JOB_NOTIFY_CHANNELS)[number][];
  @IsOptional() @IsArray() @IsIn(JOB_NOTIFY_STEPS, { each: true }) steps?: (typeof JOB_NOTIFY_STEPS)[number][];
  @IsOptional() @IsBoolean() trackingLink?: boolean;
}

class TypeBody {
  @IsString() @MaxLength(60) name!: string;
  @IsOptional() @IsString() @MaxLength(7) color?: string;
  @IsOptional() @IsInt() @Min(5) @Max(1440) durationMin?: number;
  @IsOptional() @ValidateNested() @Type(() => ProofBody) proof?: ProofBody;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => FieldDefBody) fields?: FieldDefBody[];
  @IsOptional() @ValidateNested() @Type(() => NotifyBody) notify?: NotifyBody;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(999) sortOrder?: number;
}

class CustomerBodyDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(80) contactName?: string | null;
  @IsOptional() @IsString() @MaxLength(20) mobile?: string | null;
  @IsOptional() @IsString() @MaxLength(200) email?: string | null;
  @IsOptional() @IsString() @MaxLength(300) address?: string | null;
  @IsOptional() @IsNumber() lat?: number | null;
  @IsOptional() @IsNumber() lng?: number | null;
  @IsOptional() @IsInt() @Min(30) @Max(2000) radiusM?: number | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsString() @MaxLength(500) notes?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

class ImportBody {
  @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => CustomerBodyDto) rows!: CustomerBodyDto[];
  @IsBoolean() commit!: boolean;
}

class JobBodyDto {
  @IsUUID() typeId!: string;
  @IsString() @MaxLength(120) title!: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @IsIn(JOB_PRIORITIES) priority?: JobPriority;
  @IsOptional() @IsUUID() customerId?: string | null;
  @IsOptional() @IsString() @MaxLength(80) contactName?: string | null;
  @IsOptional() @IsString() @MaxLength(20) contactMobile?: string | null;
  @IsOptional() @IsString() @MaxLength(200) contactEmail?: string | null;
  @IsOptional() @IsString() @MaxLength(300) address?: string | null;
  @IsOptional() @IsNumber() lat?: number | null;
  @IsOptional() @IsNumber() lng?: number | null;
  @IsOptional() @IsInt() @Min(30) @Max(2000) radiusM?: number | null;
  @IsString() @MaxLength(10) day!: string;
  @IsOptional() @IsInt() @Min(0) @Max(1440) windowFrom?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1440) windowTo?: number | null;
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
}

class PhoneJobBody extends JobBodyDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string | null;
  @IsOptional() @IsString() @MaxLength(10) declare day: string;
}

class StatusBody {
  @IsIn(JOB_STATUSES) status!: JobStatus;
  @IsOptional() @IsString() @MaxLength(1000) note?: string | null;
}

class PhoneStatusBody extends StatusBody {
  /** When the step happened, for a step saved on the phone without signal. */
  @IsOptional() @IsISO8601() at?: string | null;
  @IsOptional() @IsNumber() lat?: number | null;
  @IsOptional() @IsNumber() lng?: number | null;
  @IsOptional() @IsObject() answers?: Record<string, unknown>;
  /** Could not complete: the day the customer asked us to come back. */
  @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) retryDay?: string | null;
}

class PhoneSaveBody {
  @IsOptional() @IsString() @MaxLength(1000) note?: string | null;
  @IsOptional() @IsObject() answers?: Record<string, unknown>;
  @IsOptional() @IsNumber() collected?: number | null;
  @IsOptional() @IsString() @MaxLength(10) collectMethod?: string | null;
  @IsOptional() @IsString() @MaxLength(60) collectRef?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(50) orderItems?: unknown[];
}

class OtpBody {
  @IsString() @MaxLength(10) code!: string;
}

class RepeatBody {
  @IsArray() @ArrayMaxSize(60) @IsString({ each: true }) days!: string[];
}

class SettingsBody {
  @IsBoolean() staffCanCreate!: boolean;
  @IsBoolean() staffCanReject!: boolean;
  @IsBoolean() autoArrive!: boolean;
  @IsString() @MaxLength(6) numberPrefix!: string;
  @IsOptional() @IsArray() @IsString({ each: true }) @MaxLength(60, { each: true }) failReasons?: string[];
  @IsOptional() @IsBoolean() assignMany?: boolean;
  @IsOptional() @IsString() @MaxLength(320) upiId?: string | null;
  @IsOptional() @IsString() @MaxLength(50) upiName?: string | null;
  @IsOptional() @IsBoolean() cashHandover?: boolean;
}

class CashBody {
  @IsUUID() objectId!: string;
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) day!: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(10_000_000) amount?: number;
  @IsOptional() @IsString() @MaxLength(200) note?: string | null;
}

class FollowUpBody {
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) day!: string;
}

class AssignManyBody {
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) ids!: string[];
  @IsUUID() assigneeId!: string;
  @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) day?: string | null;
  /** Plan a route: keep the order of ids as the visiting order. */
  @IsOptional() @IsBoolean() inOrder?: boolean;
}

class ListQuery {
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
  @IsOptional() @IsString() @MaxLength(200) status?: string;
  /** A staff member, or none = not assigned yet. */
  @IsOptional() @Matches(/^(none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i) assigneeId?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() typeId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) pageSize?: number;
}

class RateBody {
  @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/** Field jobs (company add-on): the web / VeeTrax app side. */
@Controller('jobs')
export class FieldJobsController {
  constructor(private readonly jobs: FieldJobsService) {}

  @Get('settings') @RequirePermission('jobs', 'view')
  settings(@Auth() ctx: AuthContext) {
    return this.jobs.settings(ctx.companyId);
  }

  @Put('settings') @RequirePermission('jobs', 'edit')
  saveSettings(@Auth() ctx: AuthContext, @Body() b: SettingsBody) {
    return this.jobs.saveSettings(ctx, b);
  }

  @Get('types') @RequirePermission('jobs', 'view')
  types(@Auth() ctx: AuthContext) {
    return this.jobs.types(ctx.companyId);
  }

  @Post('types') @RequirePermission('jobs', 'edit')
  createType(@Auth() ctx: AuthContext, @Body() b: TypeBody) {
    return this.jobs.createType(ctx, b);
  }

  @Put('types/:id') @RequirePermission('jobs', 'edit')
  updateType(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: TypeBody) {
    return this.jobs.updateType(ctx, id, b);
  }

  @Delete('types/:id') @RequirePermission('jobs', 'edit')
  deleteType(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.deleteType(ctx, id);
  }

  @Get('customers') @RequirePermission('jobs', 'view')
  customers(@Auth() ctx: AuthContext, @Query('q') q?: string, @Query('all') all?: string) {
    return this.jobs.customers(ctx, q, all === '1');
  }

  @Post('customers') @RequirePermission('jobs', 'create')
  createCustomer(@Auth() ctx: AuthContext, @Body() b: CustomerBodyDto) {
    return this.jobs.createCustomer(ctx, b);
  }

  @Post('customers/import') @RequirePermission('jobs', 'create')
  importCustomers(@Auth() ctx: AuthContext, @Body() b: ImportBody) {
    return this.jobs.importCustomers(ctx, b.rows, b.commit);
  }

  @Put('customers/:id') @RequirePermission('jobs', 'edit')
  updateCustomer(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: CustomerBodyDto) {
    return this.jobs.updateCustomer(ctx, id, b);
  }

  @Delete('customers/:id') @RequirePermission('jobs', 'delete')
  deleteCustomer(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.deleteCustomer(ctx, id);
  }

  @Get('staff') @RequirePermission('jobs', 'view')
  staff(@Auth() ctx: AuthContext, @Query('lat') lat?: string, @Query('lng') lng?: string) {
    const near = lat && lng && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) ? { lat: Number(lat), lng: Number(lng) } : undefined;
    return this.jobs.staff(ctx, near);
  }

  @Get('plans') @RequirePermission('jobs', 'view')
  plans(@Auth() ctx: AuthContext) {
    return this.jobs.plans(ctx);
  }

  @Put('plans/:id') @RequirePermission('jobs', 'edit')
  updatePlan(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: PlanUpdateBody) {
    return this.jobs.updatePlan(ctx, id, b);
  }

  @Delete('plans/:id') @RequirePermission('jobs', 'delete')
  deletePlan(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.deletePlan(ctx, id);
  }

  @Post(':id/plan') @RequirePermission('jobs', 'create')
  createPlan(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: PlanBody) {
    return this.jobs.createPlan(ctx, id, b);
  }

  @Get('needs-action') @RequirePermission('jobs', 'view')
  needsAction(@Auth() ctx: AuthContext) {
    return this.jobs.needsAction(ctx);
  }

  @Post('assign-many') @HttpCode(200) @RequirePermission('jobs', 'edit')
  assignMany(@Auth() ctx: AuthContext, @Body() b: AssignManyBody) {
    return this.jobs.assignManyJobs(ctx, b);
  }

  @Get('routes') @RequirePermission('jobs', 'view')
  routes(@Auth() ctx: AuthContext, @Query('day') day?: string) {
    return this.jobs.routesToday(ctx, day);
  }

  @Get('cash') @RequirePermission('jobs', 'view')
  cash(@Auth() ctx: AuthContext, @Query('day') day?: string) {
    return this.jobs.cashDay(ctx, day);
  }

  @Post('cash/receive') @HttpCode(200) @RequirePermission('jobs', 'approve')
  cashReceive(@Auth() ctx: AuthContext, @Body() b: CashBody) {
    return this.jobs.cashReceive(ctx, { objectId: b.objectId, day: b.day, amount: b.amount ?? 0, note: b.note });
  }

  @Post('cash/undo') @HttpCode(200) @RequirePermission('jobs', 'approve')
  cashUndo(@Auth() ctx: AuthContext, @Body() b: CashBody) {
    return this.jobs.cashUndo(ctx, b);
  }

  @Post(':id/follow-up') @HttpCode(200) @RequirePermission('jobs', 'create')
  followUp(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: FollowUpBody) {
    return this.jobs.followUp(ctx, id, b);
  }

  @Post(':id/follow-up/done') @HttpCode(200) @RequirePermission('jobs', 'edit')
  dismissFollowUp(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.dismissFollowUp(ctx, id);
  }

  @Get('summary') @RequirePermission('jobs', 'view')
  summary(@Auth() ctx: AuthContext, @Query('from') from: string, @Query('to') to: string) {
    return this.jobs.summary(ctx, from, to);
  }

  @Get() @RequirePermission('jobs', 'view')
  list(@Auth() ctx: AuthContext, @Query() q: ListQuery) {
    return this.jobs.list(ctx, q);
  }

  @Post() @RequirePermission('jobs', 'create')
  create(@Auth() ctx: AuthContext, @Body() b: JobBodyDto) {
    return this.jobs.create(ctx, b);
  }

  @Get(':id') @RequirePermission('jobs', 'view')
  get(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.get(ctx, id);
  }

  @Put(':id') @RequirePermission('jobs', 'edit')
  update(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: JobBodyDto) {
    return this.jobs.update(ctx, id, b);
  }

  @Put(':id/status') @RequirePermission('jobs', 'edit')
  status(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: StatusBody) {
    return this.jobs.setStatus(ctx, id, b.status, b.note ?? undefined);
  }

  @Post(':id/repeat') @RequirePermission('jobs', 'create')
  repeat(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: RepeatBody) {
    return this.jobs.repeat(ctx, id, b.days);
  }

  @Delete(':id') @RequirePermission('jobs', 'delete')
  remove(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.remove(ctx, id);
  }

  @Get(':id/report.pdf') @RequirePermission('jobs', 'view')
  async report(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    const r = await this.jobs.reportFor(ctx, id);
    return new StreamableFile(r.file, { type: 'application/pdf', disposition: `attachment; filename="${r.name}"` });
  }

  @Get(':id/photos/:photoId') @RequirePermission('jobs', 'view')
  photo(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('photoId', ParseUUIDPipe) photoId: string, @Query('size') size?: string): Promise<StreamableFile> {
    return this.jobs.photoFileFor(ctx, id, photoId, size === 'thumb');
  }
}

/** Field jobs on the staff phone (VeeTrax Tracker app, Bearer token). */
@Controller('tracker/v1/jobs')
@UseGuards(ThrottlerGuard)
export class FieldJobsTrackerController {
  constructor(
    private readonly jobs: FieldJobsService,
    private readonly tracker: MobileTrackerService,
  ) {}

  @Public() @Get() @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async list(@Headers('authorization') authorization?: string, @Query('lat') lat?: string, @Query('lng') lng?: string) {
    const la = Number(lat);
    const ln = Number(lng);
    const at = lat && lng && Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180 ? { lat: la, lng: ln } : null;
    return this.jobs.phoneJobs(await this.tracker.deviceOf(authorization), at);
  }

  @Public() @Get('history') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async history(@Headers('authorization') authorization: string | undefined, @Query('month') month?: string, @Query('customer') customer?: string) {
    return this.jobs.phoneHistory(await this.tracker.deviceOf(authorization), month, customer);
  }

  @Public() @Get(':id/upi-qr') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async upiQr(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string, @Query('amount') amount?: string) {
    return this.jobs.phoneUpiQr(await this.tracker.deviceOf(authorization), id, Number(amount));
  }

  @Public() @Post() @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async create(@Headers('authorization') authorization: string | undefined, @Body() b: PhoneJobBody) {
    return this.jobs.phoneCreate(await this.tracker.deviceOf(authorization), b);
  }

  @Public() @Post(':id/status') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async status(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string, @Body() b: PhoneStatusBody) {
    return this.jobs.phoneStatus(await this.tracker.deviceOf(authorization), id, b);
  }

  @Public() @Post(':id/save') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async save(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string, @Body() b: PhoneSaveBody) {
    return this.jobs.phoneSave(await this.tracker.deviceOf(authorization), id, b);
  }

  /** Proof photo (`kind=PHOTO`, default) or the customer's signature (`kind=SIGNATURE`); multipart `file`, up to 12 MB. */
  @Public() @Post(':id/photos') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 12 * 1024 * 1024, files: 1 } }))
  async photo(
    @Headers('authorization') authorization: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Query('kind') kind?: string,
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
  ) {
    const num = (v?: string) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    return this.jobs.phonePhoto(await this.tracker.deviceOf(authorization), id, file, kind === 'SIGNATURE' ? 'SIGNATURE' : 'PHOTO', { lat: num(lat), lng: num(lng) });
  }

  @Public() @Delete(':id/photos/:photoId') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async photoRemove(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string, @Param('photoId', ParseUUIDPipe) photoId: string) {
    return this.jobs.phonePhotoRemove(await this.tracker.deviceOf(authorization), id, photoId);
  }

  @Public() @Get(':id/photos/:photoId') @Throttle({ default: { ttl: 60_000, limit: 60 } })
  async photoFile(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string, @Param('photoId', ParseUUIDPipe) photoId: string, @Query('size') size?: string): Promise<StreamableFile> {
    return this.jobs.phonePhotoFile(await this.tracker.deviceOf(authorization), id, photoId, size === 'thumb');
  }

  @Public() @Post(':id/otp') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 3 } })
  async sendOtp(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.phoneSendOtp(await this.tracker.deviceOf(authorization), id);
  }

  @Public() @Post(':id/otp/verify') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async verifyOtp(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string, @Body() b: OtpBody) {
    return this.jobs.phoneVerifyOtp(await this.tracker.deviceOf(authorization), id, b.code);
  }
}

/** The customer's page of a completed job: status and rating (no sign-in; the token is the key). */
@Controller('public/jobs')
@UseGuards(ThrottlerGuard)
export class PublicFieldJobsController {
  constructor(private readonly jobs: FieldJobsService) {}

  @Public() @Get(':token') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  view(@Param('token') token: string) {
    return this.jobs.publicJob(token);
  }

  @Public() @Get(':token/report.pdf') @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async report(@Param('token') token: string): Promise<StreamableFile> {
    const r = await this.jobs.publicReport(token);
    return new StreamableFile(r.file, { type: 'application/pdf', disposition: `inline; filename="${r.name}"` });
  }

  @Public() @Post(':token/rate') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 5 } })
  rate(@Param('token') token: string, @Body() b: RateBody) {
    return this.jobs.rate(token, b.rating, b.note);
  }
}
