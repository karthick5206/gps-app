import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ATTENDANCE_REQUEST_KINDS, ATTENDANCE_REQUEST_STATUSES, LEAVE_HALVES, type AttendanceRequestDto, type AttendanceRequestKind, type AttendanceRequestStatus, type LeaveHalf, type PersonLeaveBalancesDto } from '@veetracer/shared';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { AuthContext } from '../access/auth-context';
import { Auth, RequirePermission } from '../access/decorators';
import { AttendanceRequestsService } from './attendance-requests.service';

export class RequestCreateBody {
  @IsIn(ATTENDANCE_REQUEST_KINDS) kind!: AttendanceRequestKind;
  @IsOptional() @IsString() @MaxLength(40) leaveTypeId?: string | null;
  @IsString() @MaxLength(10) fromDay!: string;
  @IsOptional() @IsString() @MaxLength(10) toDay?: string | null;
  @IsOptional() @IsIn(LEAVE_HALVES) half?: LeaveHalf | null;
  @IsOptional() @IsInt() @Min(0) @Max(1440) fromMin?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1440) toMin?: number | null;
  @IsOptional() @IsString() @MaxLength(300) reason?: string | null;
}

class AdminRequestBody extends RequestCreateBody {
  @IsUUID() objectId!: string;
}

class ListQuery {
  @IsOptional() @IsIn(ATTENDANCE_REQUEST_STATUSES) status?: AttendanceRequestStatus;
  @IsOptional() @IsIn(ATTENDANCE_REQUEST_KINDS) kind?: AttendanceRequestKind;
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
  @IsOptional() @IsUUID() objectId?: string;
}

class DecisionBody {
  @IsBoolean() approve!: boolean;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

class CancelBody {
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

class BalanceQuery {
  @IsOptional() @IsUUID() objectId?: string;
  @IsOptional() @IsString() day?: string;
}

class AdjustBody {
  @IsUUID() objectId!: string;
  @IsString() @MaxLength(40) leaveTypeId!: string;
  @IsNumber() @Min(-366) @Max(366) days!: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsString() day?: string;
}

/** Leave / work from home / permission requests: the admin's list and decisions, leave balances and adjustments. */
@Controller('attendance')
export class AttendanceRequestsController {
  constructor(private readonly requests: AttendanceRequestsService) {}

  @Get('requests') @RequirePermission('attendance', 'view')
  list(@Auth() ctx: AuthContext, @Query() q: ListQuery): Promise<AttendanceRequestDto[]> {
    return this.requests.list(ctx, q);
  }

  @Post('requests') @RequirePermission('attendance', 'edit')
  create(@Auth() ctx: AuthContext, @Body() body: AdminRequestBody): Promise<AttendanceRequestDto> {
    return this.requests.create(ctx, body);
  }

  @Put('requests/:id/decision') @RequirePermission('attendance', 'edit')
  decide(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecisionBody): Promise<AttendanceRequestDto> {
    return this.requests.decide(ctx, id, body);
  }

  @Put('requests/:id/cancel') @RequirePermission('attendance', 'edit')
  cancel(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: CancelBody): Promise<AttendanceRequestDto> {
    return this.requests.cancel(ctx, id, body);
  }

  @Get('leave-balances') @RequirePermission('attendance', 'view')
  balances(@Auth() ctx: AuthContext, @Query() q: BalanceQuery): Promise<PersonLeaveBalancesDto[]> {
    return this.requests.balances(ctx, q);
  }

  @Get('leave-adjustments/:objectId') @RequirePermission('attendance', 'view')
  adjustments(@Auth() ctx: AuthContext, @Param('objectId', ParseUUIDPipe) objectId: string) {
    return this.requests.adjustments(ctx, objectId);
  }

  @Post('leave-adjustments') @RequirePermission('attendance', 'edit')
  adjust(@Auth() ctx: AuthContext, @Body() body: AdjustBody): Promise<PersonLeaveBalancesDto> {
    return this.requests.adjust(ctx, body);
  }
}
