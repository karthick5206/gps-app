import { Body, Controller, Get, Headers, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Equals, IsIn, IsString, IsUUID, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { AuthContext } from '../access/auth-context';
import { Auth, Public } from '../access/decorators';
import { MobileTrackerService } from '../mobile-tracker/mobile-tracker.service';
import { PURGE_KINDS, type PurgeKind } from './purge-plan';
import { PurgeService } from './purge.service';

class PurgeParams {
  @IsIn(PURGE_KINDS) kind!: PurgeKind;
  @IsUUID() id!: string;
}

class PurgeBody {
  @IsString() @MaxLength(200) confirm!: string;
}

/** Any signed-in user: delete my own account (personal) or my login (company user). */
@Controller('me/account')
export class AccountDeletionController {
  constructor(private readonly service: PurgeService) {}

  @Post('delete') @HttpCode(200)
  delete(@Auth() ctx: AuthContext, @Body() body: PurgeBody) {
    return this.service.deleteOwnAccount(ctx, body.confirm);
  }
}

class TrackerDeleteBody {
  /** The app sends the literal word after the user confirmed, so a stray call can't delete anything. */
  @Equals('DELETE') confirm!: string;
}

/** VeeTrax Tracker "Delete account": authorised by the phone's tracker token (no second OTP), see deleteTrackerPhone. */
@Controller('tracker/v1/account')
@UseGuards(ThrottlerGuard)
export class TrackerAccountDeletionController {
  constructor(
    private readonly service: PurgeService,
    private readonly tracker: MobileTrackerService,
  ) {}

  @Public() @Post('delete') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 3 } })
  async delete(@Headers('authorization') authorization: string | undefined, @Body() _body: TrackerDeleteBody, @Req() req: Request) {
    const { deviceId } = await this.tracker.phoneSession(authorization);
    const result = await this.service.deleteTrackerPhone(deviceId, req.ip ?? null);
    this.tracker.forgetDevice(deviceId);
    return result;
  }
}

/** Super Admin only (checked in the service): preview what a permanent delete removes, then do it. */
@Controller('admin/purge')
export class PurgeController {
  constructor(private readonly service: PurgeService) {}

  @Get(':kind/:id')
  preview(@Auth() ctx: AuthContext, @Param() p: PurgeParams) {
    return this.service.preview(ctx, p.kind, p.id);
  }

  @Post(':kind/:id') @HttpCode(200)
  purge(@Auth() ctx: AuthContext, @Param() p: PurgeParams, @Body() body: PurgeBody) {
    return this.service.purge(ctx, p.kind, p.id, body.confirm);
  }
}
