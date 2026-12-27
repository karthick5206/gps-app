import { BadRequestException, ForbiddenException, Injectable, NotFoundException, StreamableFile, Logger } from '@nestjs/common';
import type { FaceStatus } from '@veetracer/shared';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { objectScopeWhere } from '../access/access-rules';
import { AuthContext } from '../access/auth-context';
import { FACES_DIR, AttendanceService } from '../attendance/attendance.service';
import { faceTicketFor } from '../attendance/checkin-codes';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { bestMatch, FACE_MATCH_MIN, FACE_TURN_MIN, FaceEngine, faceSimilarity, type FaceReading } from './face-engine';

export interface FaceProfileDto {
  id: string;
  objectId: string;
  name: string;
  status: FaceStatus | 'REPLACED';
  source: 'SELF' | 'ADMIN';
  createdAt: string;
  decidedAt: string | null;
  note: string | null;
}

export interface FaceCheckDto {
  ok: boolean;
  /** Similarity with the registered face (0–1), null without one. */
  score: number | null;
  /** The head turned between the two photos (a printed photo can't). */
  live: boolean;
  /** Send with the Check In press (3 minutes). */
  ticket: string | null;
  message: string | null;
  status: FaceStatus;
}

/** Minimum face size against the photo's short side: further away than this is too small to compare. */
const MIN_FACE_SIZE = 0.18;

/**
 * Face match for Check In (identity check FACE / BOTH):
 * - Registration: 3 photos from the Tracker (straight, a little left, a little right) or taken by the admin. Each must
 *   show one face, close enough, the same person in all, with the head turned between them. Only the face codes and
 *   one small face photo are kept. A registration from the phone waits for the admin; one by the admin counts at once.
 * - Check: 2 photos just before Check In (straight, then turned). Both are compared with the approved face, and the
 *   head must turn. The result goes back as a signed ticket the phone sends with the press; the photo is kept for the admin.
 */
@Injectable()
export class FaceService {
  private readonly logger = new Logger('Face');
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: FaceEngine,
    private readonly attendance: AttendanceService,
    private readonly audit: AuditService,
  ) {}

  private async person(deviceId: string) {
    const c = await this.attendance.phonePerson(deviceId);
    if (!c) throw new NotFoundException('Attendance is not on for this phone');
    return c;
  }

  /** Reads and checks registration photos: one face each, close enough, the same person, the head turned. */
  private async readRegistration(photos: Buffer[]): Promise<FaceReading[]> {
    if (photos.length < 2 || photos.length > 5) throw new BadRequestException('Take 3 photos of your face');
    const read: FaceReading[] = [];
    for (const [i, p] of photos.entries()) {
      const r = await this.engine.read(p).catch((e: Error) => (this.logger.warn(`Face read failed (${p.length} bytes): ${e.message}`), null));
      const n = `Photo ${i + 1}`;
      this.logger.log(`Registration photo ${i + 1}: ${p.length} bytes, faces ${r?.faces ?? 'error'}, size ${r?.size.toFixed(2) ?? '-'}, turn ${r?.turn.toFixed(2) ?? '-'}`);
      if (!r?.code) throw new BadRequestException(`${n}: no face found. Face the camera in good light.`);
      if (r.faces > 1) throw new BadRequestException(`${n}: more than one face. Only you should be in the photo.`);
      if (r.size < MIN_FACE_SIZE) throw new BadRequestException(`${n}: your face is too small. Hold the phone closer.`);
      read.push(r);
    }
    this.logger.log(`Registration same-person scores: ${read.slice(1).map((r) => faceSimilarity(read[0].code!, r.code!).toFixed(2)).join(', ')}`);
    for (let i = 1; i < read.length; i++) if (faceSimilarity(read[0].code!, read[i].code!) < FACE_MATCH_MIN) throw new BadRequestException('The photos do not look like the same person. Take them again.');
    const turns = read.map((r) => r.turn);
    if (Math.max(...turns) - Math.min(...turns) < FACE_TURN_MIN) throw new BadRequestException('Turn your head a little left and right for the 2nd and 3rd photo.');
    return read;
  }

  private async saveProfile(companyId: string, objectId: string, read: FaceReading[], source: 'SELF' | 'ADMIN', userId: string | null, note: string | null = null) {
    const id = randomUUID();
    const key = `profiles/${id}.jpg`;
    await mkdir(join(FACES_DIR, 'profiles'), { recursive: true });
    // The straightest photo is the one the admin sees.
    const best = read.reduce((a, b) => (Math.abs(b.turn) < Math.abs(a.turn) ? b : a));
    await writeFile(join(FACES_DIR, key), best.thumb!);
    // A new registration replaces one still waiting.
    const old = await this.prisma.faceProfile.findMany({ where: { objectId, status: 'PENDING' }, select: { id: true, photoKey: true } });
    if (old.length) {
      await this.prisma.faceProfile.deleteMany({ where: { id: { in: old.map((x) => x.id) } } });
      await Promise.all(old.map((x) => rm(join(FACES_DIR, x.photoKey), { force: true })));
    }
    if (source === 'ADMIN') await this.prisma.faceProfile.updateMany({ where: { objectId, status: 'APPROVED' }, data: { status: 'REPLACED' } });
    await this.prisma.faceProfile.create({
      data: { id, companyId, objectId, status: source === 'ADMIN' ? 'APPROVED' : 'PENDING', source, embeddings: read.map((r) => r.code!.map((v) => Math.round(v * 1e6) / 1e6)), photoKey: key, decidedAt: source === 'ADMIN' ? new Date() : null, decidedById: userId, note },
    });
  }

  // ───────────── Tracker ─────────────

  async phoneEnrol(deviceId: string, photos: Buffer[], consent: boolean): Promise<{ status: FaceStatus }> {
    // Store rules + DPDP: the person agrees on the phone before any face photo is kept.
    if (!consent) throw new BadRequestException('Agree to the face check notice first');
    const c = await this.person(deviceId);
    const read = await this.readRegistration(photos);
    await this.saveProfile(c.companyId, c.p.id, read, 'SELF', null, `Consent given on the phone ${new Date().toISOString()}`);
    await this.attendance.raiseFor(c.companyId, c.p, 'ATTENDANCE_REQUEST', 'Registered their face for Check In. Approve it in Staff attendance → Faces.').catch(() => undefined);
    return { status: await this.attendance.faceStatusOf(c.p.id) };
  }

  async phoneCheck(deviceId: string, photos: Buffer[]): Promise<FaceCheckDto> {
    const c = await this.person(deviceId);
    const status = await this.attendance.faceStatusOf(c.p.id);
    if (status !== 'APPROVED') return { ok: false, score: null, live: false, ticket: null, message: status === 'PENDING' ? 'Your face registration waits for your admin' : 'Register your face first', status };
    if (photos.length !== 2) throw new BadRequestException('Take the 2 face photos');
    const profile = await this.prisma.faceProfile.findFirst({ where: { objectId: c.p.id, status: 'APPROVED' }, orderBy: { decidedAt: 'desc' }, select: { embeddings: true } });
    const registered = (profile?.embeddings as number[][] | undefined) ?? [];
    const [a, b] = await Promise.all(photos.map((p) => this.engine.read(p).catch((e: Error) => (this.logger.warn(`Face read failed (${p.length} bytes): ${e.message}`), null))));
    let message: string | null = null;
    if (!a?.code || !b?.code) message = 'No face found. Face the camera in good light.';
    const score = a?.code && b?.code ? Math.min(bestMatch(a.code, registered), bestMatch(b.code, registered)) : 0;
    const live = !!a?.code && !!b?.code && Math.abs(a.turn - b.turn) >= FACE_TURN_MIN;
    if (!message && !live) message = 'Turn your head a little for the second photo.';
    const ok = !message && score >= FACE_MATCH_MIN;
    this.logger.log(`Face check: faces ${a?.faces ?? 'error'}/${b?.faces ?? 'error'}, score ${score.toFixed(2)}, turn change ${a && b ? Math.abs(a.turn - b.turn).toFixed(2) : '-'}, ok ${ok}`);
    if (!message && !ok) message = 'Your face did not match your registered face.';
    // Keep the check-in face for the admin (the straight photo, small).
    let photoKey: string | null = null;
    if (a?.code) {
      photoKey = `checks/${c.day.slice(0, 7)}/${randomUUID()}.jpg`;
      await mkdir(join(FACES_DIR, 'checks', c.day.slice(0, 7)), { recursive: true });
      await writeFile(join(FACES_DIR, photoKey), await sharp(photos[0]).rotate().resize(480, 480, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer());
    }
    const ticket = faceTicketFor({ deviceId, objectId: c.p.id, score, ok, photoKey }, Date.now());
    return { ok, score: Math.round(score * 1000) / 1000, live, ticket, message, status };
  }

  // ───────────── web (admin) ─────────────

  async list(ctx: AuthContext, status?: string): Promise<FaceProfileDto[]> {
    const where = { companyId: ctx.companyId, ...(status && status !== 'ALL' ? { status } : { status: { not: 'REPLACED' } }), object: objectScopeWhere(ctx) };
    const rows = await this.prisma.faceProfile.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, select: { id: true, objectId: true, status: true, source: true, createdAt: true, decidedAt: true, note: true, object: { select: { name: true } } } });
    return rows.map((r) => ({ id: r.id, objectId: r.objectId, name: r.object.name, status: r.status as FaceProfileDto['status'], source: r.source as 'SELF' | 'ADMIN', createdAt: r.createdAt.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null, note: r.note }));
  }

  private async own(ctx: AuthContext, id: string) {
    const r = await this.prisma.faceProfile.findFirst({ where: { id, companyId: ctx.companyId, object: objectScopeWhere(ctx) } });
    if (!r) throw new NotFoundException('Face registration not found');
    return r;
  }

  async photo(ctx: AuthContext, id: string): Promise<StreamableFile> {
    const r = await this.own(ctx, id);
    return new StreamableFile(createReadStream(join(FACES_DIR, r.photoKey)), { type: 'image/jpeg', disposition: 'inline' });
  }

  async decide(ctx: AuthContext, id: string, approve: boolean, note?: string): Promise<FaceProfileDto[]> {
    const r = await this.own(ctx, id);
    if (r.status !== 'PENDING') throw new BadRequestException('Only a registration waiting for approval can be decided');
    if (approve) await this.prisma.faceProfile.updateMany({ where: { objectId: r.objectId, status: 'APPROVED' }, data: { status: 'REPLACED' } });
    await this.prisma.faceProfile.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedAt: new Date(), decidedById: ctx.userId, note: note?.trim() || null } });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FaceProfile', entityId: id, before: { status: r.status }, after: { status: approve ? 'APPROVED' : 'REJECTED' } });
    return this.list(ctx, 'PENDING');
  }

  /** The admin registers a person's face (counts at once). */
  async adminEnrol(ctx: AuthContext, objectId: string, photos: Buffer[]): Promise<FaceProfileDto[]> {
    const o = await this.prisma.trackedObject.findFirst({ where: { id: objectId, companyId: ctx.companyId, ...objectScopeWhere(ctx) }, select: { id: true } });
    if (!o) throw new ForbiddenException('Choose one of your staff');
    const read = await this.readRegistration(photos);
    await this.saveProfile(ctx.companyId, objectId, read, 'ADMIN', ctx.userId);
    await this.audit.record(ctx, { action: 'CREATE', entity: 'FaceProfile', entityId: objectId, before: null, after: { source: 'ADMIN' } });
    return this.list(ctx);
  }

  /** Deletes all of a person's face data (left the company, or asked for it to be removed). */
  async remove(ctx: AuthContext, objectId: string): Promise<{ deleted: number }> {
    const rows = await this.prisma.faceProfile.findMany({ where: { objectId, companyId: ctx.companyId, object: objectScopeWhere(ctx) }, select: { id: true, photoKey: true } });
    await this.prisma.faceProfile.deleteMany({ where: { id: { in: rows.map((x) => x.id) } } });
    await Promise.all(rows.map((x) => rm(join(FACES_DIR, x.photoKey), { force: true })));
    await this.audit.record(ctx, { action: 'DELETE', entity: 'FaceProfile', entityId: objectId, before: { count: rows.length }, after: null });
    return { deleted: rows.length };
  }
}
