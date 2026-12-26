import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, StreamableFile, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AuthContext } from '../access/auth-context';
import { Auth, Public, RequirePermission } from '../access/decorators';
import { MobileTrackerService } from '../mobile-tracker/mobile-tracker.service';
import { FaceService } from './face.service';

const PHOTOS = (n: number) => FilesInterceptor('photos', n, { limits: { fileSize: 10 * 1024 * 1024, files: n } });
const buffers = (files: { buffer: Buffer }[] | undefined) => (files ?? []).map((f) => f.buffer);

class DecisionBody {
  @IsBoolean() approve!: boolean;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

class ListQuery {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'ALL']) status?: string;
}

/** Face registrations for Check In (web): approve, reject, register for a person, delete a person's face data. */
@Controller('attendance/faces')
export class FaceController {
  constructor(private readonly faces: FaceService) {}

  @Get() @RequirePermission('attendance', 'view')
  list(@Auth() ctx: AuthContext, @Query() q: ListQuery) {
    return this.faces.list(ctx, q.status);
  }

  @Get(':id/photo') @RequirePermission('attendance', 'view')
  photo(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string): Promise<StreamableFile> {
    return this.faces.photo(ctx, id);
  }

  @Post(':id/decision') @HttpCode(200) @RequirePermission('attendance', 'edit')
  decide(@Auth() ctx: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: DecisionBody) {
    return this.faces.decide(ctx, id, b.approve, b.note);
  }

  /** Multipart `photos` (2–5): the admin registers the person's face; it counts at once. */
  @Post('person/:objectId') @HttpCode(200) @RequirePermission('attendance', 'edit') @UseInterceptors(PHOTOS(5))
  enrol(@Auth() ctx: AuthContext, @Param('objectId', ParseUUIDPipe) objectId: string, @UploadedFiles() files: { buffer: Buffer }[] | undefined) {
    return this.faces.adminEnrol(ctx, objectId, buffers(files));
  }

  @Delete('person/:objectId') @RequirePermission('attendance', 'edit')
  remove(@Auth() ctx: AuthContext, @Param('objectId', ParseUUIDPipe) objectId: string) {
    return this.faces.remove(ctx, objectId);
  }
}

/** Tracker: register the face, and the face check just before Check In / Out. */
@Controller('tracker/v1/face')
@UseGuards(ThrottlerGuard)
export class FaceTrackerController {
  constructor(
    private readonly faces: FaceService,
    private readonly tracker: MobileTrackerService,
  ) {}

  /** Multipart `photos` (3: straight, a little left, a little right). */
  @Public() @Post('enrol') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 5 } }) @UseInterceptors(PHOTOS(5))
  async enrol(@Headers('authorization') authorization: string | undefined, @UploadedFiles() files: { buffer: Buffer }[] | undefined, @Body('consent') consent: string | undefined) {
    return this.faces.phoneEnrol(await this.tracker.deviceOf(authorization), buffers(files), consent === 'yes');
  }

  /** Multipart `photos` (2: straight, then the head turned a little). Returns the ticket to send with the press. */
  @Public() @Post('check') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } }) @UseInterceptors(PHOTOS(2))
  async check(@Headers('authorization') authorization: string | undefined, @UploadedFiles() files: { buffer: Buffer }[] | undefined) {
    return this.faces.phoneCheck(await this.tracker.deviceOf(authorization), buffers(files));
  }
}
