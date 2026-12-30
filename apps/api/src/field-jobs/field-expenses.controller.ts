import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsNumber, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { AuthContext } from '../access/auth-context';
import { Auth, Public, RequirePermission } from '../access/decorators';
import { MobileTrackerService } from '../mobile-tracker/mobile-tracker.service';
import { FieldExpensesService } from './field-expenses.service';

class DecisionBody {
  @IsIn(['APPROVED', 'REJECTED', 'PAID', 'PENDING']) status!: 'APPROVED' | 'REJECTED' | 'PAID' | 'PENDING';
  @IsOptional() @IsString() @MaxLength(300) note?: string | null;
  @IsOptional() @IsNumber() amount?: number | null;
  @IsOptional() @IsIn(['CASH', 'UPI', 'BANK']) method?: 'CASH' | 'UPI' | 'BANK' | null;
  @IsOptional() @IsString() @MaxLength(100) ref?: string | null;
}

class BulkBody {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[];
  @IsIn(['APPROVED', 'REJECTED']) status!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(300) note?: string | null;
}

class PayBody {
  @IsUUID() objectId!: string;
  @IsString() @MaxLength(10) from!: string;
  @IsString() @MaxLength(10) to!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids?: string[] | null;
  @IsIn(['CASH', 'UPI', 'BANK']) method!: 'CASH' | 'UPI' | 'BANK';
  @IsOptional() @IsString() @MaxLength(100) ref?: string | null;
}

/** Multipart form fields arrive as strings. */
class PhoneExpenseBody {
  @IsOptional() @IsString() @MaxLength(10) day?: string | null;
  @IsString() @MaxLength(20) category!: string;
  @Type(() => Number) @IsNumber() amount!: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
  @IsOptional() @IsUUID() jobId?: string | null;
  @IsOptional() @Type(() => Number) @IsNumber() lat?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber() lng?: number | null;
}

/** Admin: staff expense claims (web Field jobs → Expenses, VeeTrax app). */
@Controller('jobs/expenses')
export class FieldExpensesController {
  constructor(private readonly expenses: FieldExpensesService) {}

  @Get() @RequirePermission('jobs', 'view')
  list(@Auth() ctx: AuthContext, @Query('from') from: string, @Query('to') to: string, @Query('status') status?: string, @Query('objectId') objectId?: string) {
    return this.expenses.list(ctx, { from, to, status, objectId });
  }

  @Get('summary') @RequirePermission('jobs', 'view')
  summary(@Auth() ctx: AuthContext, @Query('from') from: string, @Query('to') to: string) {
    return this.expenses.summary(ctx, { from, to });
  }

  @Put('bulk') @RequirePermission('jobs', 'approve')
  bulk(@Auth() ctx: AuthContext, @Body() b: BulkBody) {
    return this.expenses.bulk(ctx, b);
  }

  @Post('pay') @HttpCode(200) @RequirePermission('jobs', 'approve')
  pay(@Auth() ctx: AuthContext, @Body() b: PayBody) {
    return this.expenses.pay(ctx, b);
  }

  @Put(':id/decision') @RequirePermission('jobs', 'approve')
  decide(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: DecisionBody) {
    return this.expenses.decide(ctx, id, b);
  }

  @Get(':id/photo') @RequirePermission('jobs', 'view')
  photo(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return this.expenses.photoFor(ctx, id);
  }
}

/** Same admin endpoints for companies with the Expense claims add-on only (menu "expense_claims"). */
@Controller('expense-claims')
export class ExpenseClaimsController {
  constructor(private readonly expenses: FieldExpensesService) {}

  @Get() @RequirePermission('expense_claims', 'view')
  list(@Auth() ctx: AuthContext, @Query('from') from: string, @Query('to') to: string, @Query('status') status?: string, @Query('objectId') objectId?: string) {
    return this.expenses.list(ctx, { from, to, status, objectId });
  }

  @Get('summary') @RequirePermission('expense_claims', 'view')
  summary(@Auth() ctx: AuthContext, @Query('from') from: string, @Query('to') to: string) {
    return this.expenses.summary(ctx, { from, to });
  }

  @Put('bulk') @RequirePermission('expense_claims', 'approve')
  bulk(@Auth() ctx: AuthContext, @Body() b: BulkBody) {
    return this.expenses.bulk(ctx, b);
  }

  @Post('pay') @HttpCode(200) @RequirePermission('expense_claims', 'approve')
  pay(@Auth() ctx: AuthContext, @Body() b: PayBody) {
    return this.expenses.pay(ctx, b);
  }

  @Put(':id/decision') @RequirePermission('expense_claims', 'approve')
  decide(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: DecisionBody) {
    return this.expenses.decide(ctx, id, b);
  }

  @Get(':id/photo') @RequirePermission('expense_claims', 'view')
  photo(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return this.expenses.photoFor(ctx, id);
  }
}

/** Staff phone: own expense claims (VeeTrax Tracker app, Bearer token). */
@Controller('tracker/v1/expenses')
@UseGuards(ThrottlerGuard)
export class FieldExpensesTrackerController {
  constructor(
    private readonly expenses: FieldExpensesService,
    private readonly tracker: MobileTrackerService,
  ) {}

  @Public() @Get() @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async list(@Headers('authorization') authorization: string | undefined, @Query('month') month?: string) {
    return this.expenses.phoneList(await this.tracker.deviceOf(authorization), month);
  }

  @Public() @Get('history') @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async history(@Headers('authorization') authorization: string | undefined) {
    return this.expenses.phoneHistory(await this.tracker.deviceOf(authorization));
  }

  @Public() @Post() @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 12 * 1024 * 1024, files: 1 } }))
  async create(@Headers('authorization') authorization: string | undefined, @Body() b: PhoneExpenseBody, @UploadedFile() file?: { buffer: Buffer }) {
    return this.expenses.phoneCreate(await this.tracker.deviceOf(authorization), b, file);
  }

  @Public() @Delete(':id') @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async remove(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.phoneRemove(await this.tracker.deviceOf(authorization), id);
  }

  @Public() @Get(':id/photo') @Throttle({ default: { ttl: 60_000, limit: 60 } })
  async photo(@Headers('authorization') authorization: string | undefined, @Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return this.expenses.phonePhoto(await this.tracker.deviceOf(authorization), id);
  }
}
