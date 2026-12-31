import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { TrackerPushService } from '../notifier/tracker-push.service';
import type { StaffNotice } from '@prisma/client';
import { noticeError, type NoticeAudience, type PhoneAttention, type PhoneNoticeDto, type StaffNoticeDto, type StaffNoticeSeenDto } from '@veetracer/shared';
import { AuthContext } from '../access/auth-context';
import { AuditService } from '../audit/audit.service';
import { MOBILE_MODEL_PROTOCOL } from '../mobile-tracker/mobile-tracker.logic';
import { PrismaService } from '../prisma/prisma.service';

export interface NoticeBody {
  title: string;
  body: string;
  important?: boolean;
  mustRead?: boolean;
  audience: NoticeAudience;
  branchIds?: string[];
  objectIds?: string[];
  startsAt?: string | null;
  endsAt?: string | null;
}

interface Recipient {
  id: string;
  name: string;
  branchId: string | null;
}

/** A notice is told to a phone this long after it starts at most (older ones only show in the list). */
const NOTIFY_WITHIN_MS = 7 * 86_400_000;

/**
 * Plain-text notices from the company admin to staff with the Tracker app: a phone notification (in the answer to a
 * position upload, once per notice and person) and a card on Home until the notice ends. "Seen" = opened in the app.
 */
@Injectable()
export class StaffNoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly push?: TrackerPushService,
  ) {}

  /** People in the company with a Tracker phone (active), who a notice can reach. */
  private async phonePeople(companyId: string): Promise<Recipient[]> {
    return this.prisma.trackedObject.findMany({
      where: { companyId, isActive: true, assignments: { some: { toTime: null, device: { model: { protocol: MOBILE_MODEL_PROTOCOL } } } } },
      select: { id: true, name: true, branchId: true },
      orderBy: { name: 'asc' },
    });
  }

  private reaches(n: Pick<StaffNotice, 'audience' | 'branchIds' | 'objectIds'>, p: Recipient): boolean {
    if (n.audience === 'BRANCHES') return !!p.branchId && n.branchIds.includes(p.branchId);
    if (n.audience === 'PEOPLE') return n.objectIds.includes(p.id);
    return true;
  }

  private async dtos(companyId: string, rows: StaffNotice[]): Promise<StaffNoticeDto[]> {
    if (!rows.length) return [];
    const people = await this.phonePeople(companyId);
    const seen = await this.prisma.staffNoticeSeen.groupBy({ by: ['noticeId'], where: { noticeId: { in: rows.map((r) => r.id) }, seenAt: { not: null } }, _count: { _all: true } });
    const seenCount = new Map(seen.map((x) => [x.noticeId, x._count._all]));
    const acks = await this.prisma.staffNoticeSeen.groupBy({ by: ['noticeId'], where: { noticeId: { in: rows.map((r) => r.id) }, ackAt: { not: null } }, _count: { _all: true } });
    const ackCount = new Map(acks.map((x) => [x.noticeId, x._count._all]));
    const userIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
    const userName = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      important: r.important,
      audience: r.audience as NoticeAudience,
      branchIds: r.branchIds,
      objectIds: r.objectIds,
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      createdBy: r.createdById ? (userName.get(r.createdById) ?? null) : null,
      recipients: people.filter((p) => this.reaches(r, p)).length,
      seen: seenCount.get(r.id) ?? 0,
      mustRead: r.mustRead,
      acked: ackCount.get(r.id) ?? 0,
    }));
  }

  async list(ctx: AuthContext): Promise<StaffNoticeDto[]> {
    const rows = await this.prisma.staffNotice.findMany({ where: { companyId: ctx.companyId, deletedAt: null }, orderBy: { startsAt: 'desc' }, take: 200 });
    return this.dtos(ctx.companyId, rows);
  }

  private async clean(ctx: AuthContext, b: NoticeBody) {
    const n = {
      title: (b.title ?? '').trim(),
      body: (b.body ?? '').trim(),
      important: !!b.important || !!b.mustRead,
      audience: b.audience,
      branchIds: b.audience === 'BRANCHES' ? [...new Set(b.branchIds ?? [])] : [],
      objectIds: b.audience === 'PEOPLE' ? [...new Set(b.objectIds ?? [])] : [],
      startsAt: b.startsAt || new Date().toISOString(),
      endsAt: b.endsAt || null,
    };
    const error = noticeError(n);
    if (error) throw new BadRequestException(error);
    if (n.branchIds.length && (await this.prisma.branch.count({ where: { id: { in: n.branchIds }, companyId: ctx.companyId } })) !== n.branchIds.length) throw new BadRequestException('Choose your own branches');
    if (n.objectIds.length && (await this.prisma.trackedObject.count({ where: { id: { in: n.objectIds }, companyId: ctx.companyId } })) !== n.objectIds.length) throw new BadRequestException('Choose your own staff');
    return { ...n, mustRead: !!b.mustRead, startsAt: new Date(n.startsAt), endsAt: n.endsAt ? new Date(n.endsAt) : null };
  }

  async create(ctx: AuthContext, b: NoticeBody): Promise<StaffNoticeDto> {
    const data = await this.clean(ctx, b);
    const r = await this.prisma.staffNotice.create({ data: { ...data, companyId: ctx.companyId, createdById: ctx.userId } });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'StaffNotice', entityId: r.id, after: { title: r.title, audience: r.audience } });
    // Push now when it is already showing (a notice set for later reaches phones on their next upload).
    if (this.push && r.startsAt.getTime() <= Date.now() + 60_000) {
      const to = (await this.phonePeople(ctx.companyId)).filter((p) => this.reaches(r, p)).map((p) => p.id);
      void this.push.toPeople(to, `${r.mustRead ? 'Must read: ' : 'Notice: '}${r.title}`, r.body.replace(/\s+/g, ' ').slice(0, 200), { screen: 'notice', id: r.id });
    }
    return (await this.dtos(ctx.companyId, [r]))[0];
  }

  /** Editing changes the text people see; those already told are not told again. */
  async update(ctx: AuthContext, id: string, b: NoticeBody): Promise<StaffNoticeDto> {
    const before = await this.prisma.staffNotice.findFirst({ where: { id, companyId: ctx.companyId, deletedAt: null } });
    if (!before) throw new NotFoundException('Notice not found');
    const data = await this.clean(ctx, b);
    const r = await this.prisma.staffNotice.update({ where: { id }, data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'StaffNotice', entityId: id, before: { title: before.title, body: before.body }, after: { title: r.title, body: r.body } });
    return (await this.dtos(ctx.companyId, [r]))[0];
  }

  async remove(ctx: AuthContext, id: string): Promise<void> {
    const r = await this.prisma.staffNotice.findFirst({ where: { id, companyId: ctx.companyId, deletedAt: null } });
    if (!r) throw new NotFoundException('Notice not found');
    await this.prisma.staffNotice.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(ctx, { action: 'DELETE', entity: 'StaffNotice', entityId: id, before: { title: r.title } });
  }

  async seenBy(ctx: AuthContext, id: string): Promise<StaffNoticeSeenDto> {
    const n = await this.prisma.staffNotice.findFirst({ where: { id, companyId: ctx.companyId, deletedAt: null } });
    if (!n) throw new NotFoundException('Notice not found');
    const people = (await this.phonePeople(ctx.companyId)).filter((p) => this.reaches(n, p));
    const marks = await this.prisma.staffNoticeSeen.findMany({ where: { noticeId: id, seenAt: { not: null } }, select: { objectId: true, seenAt: true, ackAt: true } });
    const at = new Map(marks.map((m) => [m.objectId, m.seenAt!]));
    const ack = new Map(marks.map((m) => [m.objectId, m.ackAt]));
    return {
      seen: people.filter((p) => at.has(p.id)).map((p) => ({ objectId: p.id, name: p.name, seenAt: at.get(p.id)!.toISOString(), ackAt: ack.get(p.id)?.toISOString() ?? null })),
      notSeen: people.filter((p) => !at.has(p.id)).map((p) => ({ objectId: p.id, name: p.name })),
    };
  }

  /** Must-read: tell everyone who hasn't tapped "I have read this" again (the phone notification comes back). */
  async remind(ctx: AuthContext, id: string): Promise<{ reminded: number }> {
    const n = await this.prisma.staffNotice.findFirst({ where: { id, companyId: ctx.companyId, deletedAt: null } });
    if (!n) throw new NotFoundException('Notice not found');
    const people = (await this.phonePeople(ctx.companyId)).filter((p) => this.reaches(n, p));
    const done = new Set((await this.prisma.staffNoticeSeen.findMany({ where: { noticeId: id, ...(n.mustRead ? { ackAt: { not: null } } : { seenAt: { not: null } }) }, select: { objectId: true } })).map((m) => m.objectId));
    const ids = people.filter((p) => !done.has(p.id)).map((p) => p.id);
    if (ids.length) await this.prisma.staffNoticeSeen.updateMany({ where: { noticeId: id, objectId: { in: ids } }, data: { notifiedAt: null } });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'StaffNotice', entityId: id, details: { reminded: ids.length } });
    return { reminded: ids.length };
  }

  // ───────────── the phone ─────────────

  /** The person a Tracker phone tracks (any type: notices are not only for attendance). */
  private async phonePerson(deviceId: string): Promise<(Recipient & { companyId: string }) | null> {
    const a = await this.prisma.deviceAssignment.findFirst({ where: { deviceId, toTime: null }, select: { object: { select: { id: true, name: true, branchId: true, companyId: true, isActive: true } } } });
    return a?.object?.isActive ? a.object : null;
  }

  private async current(p: Recipient & { companyId: string }, now: number): Promise<StaffNotice[]> {
    const rows = await this.prisma.staffNotice.findMany({
      where: { companyId: p.companyId, deletedAt: null, startsAt: { lte: new Date(now) }, OR: [{ endsAt: null }, { endsAt: { gt: new Date(now) } }] },
      orderBy: { startsAt: 'desc' },
      take: 50,
    });
    return rows.filter((n) => this.reaches(n, p));
  }

  async phoneList(deviceId: string, now = Date.now()): Promise<{ notices: PhoneNoticeDto[] }> {
    const p = await this.phonePerson(deviceId);
    if (!p) return { notices: [] };
    const rows = await this.current(p, now);
    const marks = rows.length ? await this.prisma.staffNoticeSeen.findMany({ where: { objectId: p.id, noticeId: { in: rows.map((r) => r.id) } }, select: { noticeId: true, seenAt: true, ackAt: true } }) : [];
    const seen = new Set(marks.filter((m) => m.seenAt).map((m) => m.noticeId));
    const acked = new Set(marks.filter((m) => m.ackAt).map((m) => m.noticeId));
    const notices = rows.map((r) => ({ id: r.id, title: r.title, body: r.body, important: r.important, startsAt: r.startsAt.toISOString(), endsAt: r.endsAt?.toISOString() ?? null, seen: seen.has(r.id), mustRead: r.mustRead, acked: acked.has(r.id) }));
    // Important ones first, then newest.
    notices.sort((a, b) => Number(b.important) - Number(a.important) || b.startsAt.localeCompare(a.startsAt));
    return { notices };
  }

  async phoneSeen(deviceId: string, noticeId: string, now = Date.now()): Promise<void> {
    const p = await this.phonePerson(deviceId);
    if (!p) throw new NotFoundException('Notice not found');
    const n = (await this.current(p, now)).find((x) => x.id === noticeId);
    if (!n) throw new NotFoundException('Notice not found');
    await this.prisma.staffNoticeSeen.upsert({ where: { noticeId_objectId: { noticeId, objectId: p.id } }, create: { noticeId, objectId: p.id, seenAt: new Date(now) }, update: { seenAt: new Date(now) } });
  }

  /** Must-read: "I have read this". */
  async phoneAck(deviceId: string, noticeId: string, now = Date.now()): Promise<void> {
    const p = await this.phonePerson(deviceId);
    if (!p) throw new NotFoundException('Notice not found');
    const n = (await this.current(p, now)).find((x) => x.id === noticeId);
    if (!n) throw new NotFoundException('Notice not found');
    const at = new Date(now);
    await this.prisma.staffNoticeSeen.upsert({ where: { noticeId_objectId: { noticeId, objectId: p.id } }, create: { noticeId, objectId: p.id, seenAt: at, ackAt: at }, update: { seenAt: at, ackAt: at } });
  }

  /** The newest notice this phone hasn't been told about (started in the last 7 days), marked as told. */
  async phoneAttention(deviceId: string, now = Date.now()): Promise<PhoneAttention | null> {
    const p = await this.phonePerson(deviceId);
    if (!p) return null;
    // Must-read notices keep asking until "I have read this" (Remind on the web clears notifiedAt).
    const rows = (await this.current(p, now)).filter((n) => n.mustRead || now - n.startsAt.getTime() < NOTIFY_WITHIN_MS);
    if (!rows.length) return null;
    const marks = await this.prisma.staffNoticeSeen.findMany({ where: { objectId: p.id, noticeId: { in: rows.map((r) => r.id) } }, select: { noticeId: true, notifiedAt: true, ackAt: true } });
    const must = new Set(rows.filter((r) => r.mustRead).map((r) => r.id));
    const told = new Set(marks.filter((m) => m.ackAt || m.notifiedAt || !must.has(m.noticeId)).map((m) => m.noticeId));
    const n = rows.find((r) => !told.has(r.id));
    if (!n) return null;
    await this.prisma.staffNoticeSeen.upsert({ where: { noticeId_objectId: { noticeId: n.id, objectId: p.id } }, create: { noticeId: n.id, objectId: p.id, notifiedAt: new Date(now) }, update: { notifiedAt: new Date(now) } });
    return { id: `notice:${n.id}`, title: n.title, text: n.body.length > 240 ? `${n.body.slice(0, 237)}…` : n.body };
  }
}
