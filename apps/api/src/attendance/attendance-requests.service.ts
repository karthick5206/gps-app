import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { TrackerPushService } from '../notifier/tracker-push.service';
import type { AttendanceRequest } from '@prisma/client';
import {
  daysOverlap,
  leaveYearOf,
  REQUEST_ADMIN_BACK_DAYS,
  REQUEST_KIND_LABELS,
  REQUEST_MAX_DAYS,
  requestDaysLabel,
  requestSpanDays,
  shiftOf,
  workingDaysIn,
  type AttendanceRequestDto,
  type AttendanceRequestKind,
  type AttendanceRequestPolicy,
  type AttendanceRequestStatus,
  type AttendanceSettingsDto,
  type LeaveBalanceDto,
  type LeaveHalf,
  type LeaveYear,
  type PersonLeaveBalancesDto,
  type PhoneRequestsDto,
} from '@veetracer/shared';
import { AuthContext } from '../access/auth-context';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, isDayKey, localDayKey } from '../summarizer/tz';
import { AttendanceService, policyOf } from './attendance.service';

export interface RequestBody {
  objectId?: string;
  kind: AttendanceRequestKind;
  leaveTypeId?: string | null;
  fromDay: string;
  toDay?: string | null;
  half?: LeaveHalf | null;
  fromMin?: number | null;
  toMin?: number | null;
  reason?: string | null;
}

interface Person {
  id: string;
  name: string;
  plateNumber: string | null;
  branchId: string | null;
  deviceId: string | null;
}

const OPEN: AttendanceRequestStatus[] = ['PENDING', 'APPROVED'];
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Staff requests: leave, work from home and permission. Staff ask in the Tracker app; the company admin approves or
 * rejects (or enters one for someone, approved at once). Approving or cancelling works saved past days out again.
 */
@Injectable()
export class AttendanceRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attendance: AttendanceService,
    @Optional() private readonly push?: TrackerPushService,
  ) {}

  private policy(s: AttendanceSettingsDto): AttendanceRequestPolicy {
    return s.requests ?? policyOf(null);
  }

  private label(r: Pick<AttendanceRequest, 'kind' | 'leaveTypeId'>, policy: AttendanceRequestPolicy): string {
    if (r.kind !== 'LEAVE') return REQUEST_KIND_LABELS[r.kind as AttendanceRequestKind] ?? r.kind;
    return policy.leaveTypes.find((t) => t.id === r.leaveTypeId)?.name ?? 'Leave';
  }

  private async toDtos(rows: AttendanceRequest[], policy: AttendanceRequestPolicy, names: Map<string, string>): Promise<AttendanceRequestDto[]> {
    const userIds = [...new Set(rows.map((r) => r.decidedById).filter((x): x is string => !!x))];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
    const userName = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      id: r.id,
      objectId: r.objectId,
      name: names.get(r.objectId) ?? '',
      kind: r.kind as AttendanceRequestKind,
      leaveTypeId: r.leaveTypeId,
      leaveTypeName: r.kind === 'LEAVE' ? this.label(r, policy) : null,
      fromDay: r.fromDay,
      toDay: r.toDay,
      half: (r.half as LeaveHalf | null) ?? null,
      fromMin: r.fromMin,
      toMin: r.toMin,
      days: r.days,
      reason: r.reason,
      status: r.status as AttendanceRequestStatus,
      createdAt: r.createdAt.toISOString(),
      byAdmin: !!r.createdById,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decidedBy: r.decidedById ? (userName.get(r.decidedById) ?? null) : null,
      decisionNote: r.decisionNote,
    }));
  }

  // ───────────── checks ─────────────

  /**
   * Checks a new request (or one about to be approved, `excludeId` = itself) against the company's policy, the
   * person's other requests and their leave balance. Returns what to store.
   */
  private async check(s: AttendanceSettingsDto, p: Person, b: RequestBody, opts: { byAdmin: boolean; today: string; excludeId?: string }) {
    const policy = this.policy(s);
    const reason = b.reason?.trim() || null;
    if (reason && reason.length > 300) throw new BadRequestException('The reason can be 300 characters at most');
    if (!isDayKey(b.fromDay)) throw new BadRequestException('Choose a valid date');
    const oneDay = b.kind === 'PERMISSION' || b.kind === 'ON_DUTY' || b.kind === 'CORRECTION';
    const toDay = oneDay ? b.fromDay : (b.toDay ?? b.fromDay);
    if (!isDayKey(toDay) || toDay < b.fromDay) throw new BadRequestException('The last day must be on or after the first day');
    if (requestSpanDays(b.fromDay, toDay) > REQUEST_MAX_DAYS) throw new BadRequestException(`A request can cover ${REQUEST_MAX_DAYS} days at most`);
    if (b.fromDay > addDays(opts.today, 366)) throw new BadRequestException('Choose a date within the next year');
    const shift = shiftOf(s, p.id, p.branchId);
    const back = opts.byAdmin ? REQUEST_ADMIN_BACK_DAYS : b.kind === 'WFH' ? 0 : policy.backDays;
    if (b.fromDay < addDays(opts.today, -back)) {
      throw new BadRequestException(back === 0 ? 'Choose today or a later day' : `You can ask for up to ${plural(back, 'day')} back`);
    }
    const others = (
      await this.prisma.attendanceRequest.findMany({ where: { objectId: p.id, status: { in: OPEN }, fromDay: { lte: addDays(toDay, 31) }, toDay: { gte: addDays(b.fromDay, -31) } } })
    ).filter((r) => r.id !== opts.excludeId);
    const range = { fromDay: b.fromDay, toDay };
    const base = { kind: b.kind, fromDay: b.fromDay, toDay, reason, leaveTypeId: null as string | null, half: null as LeaveHalf | null, fromMin: null as number | null, toMin: null as number | null, days: 0 };

    if (b.kind === 'LEAVE') {
      if (!policy.leaveOn) throw new ForbiddenException('Leave requests are switched off for your company');
      const type = policy.leaveTypes.find((t) => t.id === b.leaveTypeId);
      if (!type || (!type.active && !opts.byAdmin)) throw new BadRequestException('Choose a leave type');
      const half = b.half ?? null;
      if (half && b.fromDay !== toDay) throw new BadRequestException('A half day is for one day only');
      if (half && !type.halfDayAllowed) throw new BadRequestException(`${type.name} can't be taken as a half day`);
      const year = leaveYearOf(b.fromDay, policy.leaveYearStartMonth);
      if (toDay > year.to) throw new BadRequestException(`A request can't run past the end of the leave year (${year.to}). Ask for the days after it separately.`);
      const days = workingDaysIn(b.fromDay, toDay, shift.days, half);
      if (days <= 0) throw new BadRequestException('These days are not working days');
      for (const o of others) {
        if (!daysOverlap(o, range)) continue;
        if (o.kind === 'PERMISSION' && half) continue;
        // Two half days of the same day, different halves, are fine.
        if (o.kind === 'LEAVE' && half && o.half && o.half !== half && o.fromDay === o.toDay) continue;
        throw new ConflictException(`You already have ${this.label(o, policy).toLowerCase()} for ${requestDaysLabel(o.fromDay, o.toDay)}`);
      }
      if (type.daysPerYear !== null) {
        const bal = await this.balance(p.id, type.id, year, type.daysPerYear, opts.excludeId);
        const left = bal.allowed - bal.used - bal.pending;
        if (days > left) throw new BadRequestException(left > 0 ? `Only ${left} day${left === 1 ? '' : 's'} of ${type.name} left this leave year` : `No ${type.name} left this leave year`);
      }
      return { ...base, leaveTypeId: type.id, half, days };
    }

    if (b.kind === 'WFH') {
      if (!policy.wfhOn) throw new ForbiddenException('Work from home requests are switched off for your company');
      const days = workingDaysIn(b.fromDay, toDay, shift.days);
      if (days <= 0) throw new BadRequestException('These days are not working days');
      for (const o of others) {
        if (!['PERMISSION', 'ON_DUTY', 'CORRECTION'].includes(o.kind) && daysOverlap(o, range) && !(o.kind === 'LEAVE' && o.half)) throw new ConflictException(`You already have ${this.label(o, policy).toLowerCase()} for ${requestDaysLabel(o.fromDay, o.toDay)}`);
      }
      if (policy.wfhMaxPerMonth > 0 && !opts.byAdmin) {
        for (let m = b.fromDay.slice(0, 7); m <= toDay.slice(0, 7); m = addDays(`${m}-28`, 7).slice(0, 7)) {
          const start = `${m}-01`;
          const end = addDays(addDays(`${m}-28`, 7).slice(0, 7) + '-01', -1);
          const clip = (r: { fromDay: string; toDay: string }) => workingDaysIn(r.fromDay > start ? r.fromDay : start, r.toDay < end ? r.toDay : end, shift.days);
          const used = others.filter((o) => o.kind === 'WFH').reduce((n, o) => n + clip(o), 0);
          if (used + clip(range) > policy.wfhMaxPerMonth) throw new BadRequestException(`Work from home is limited to ${plural(policy.wfhMaxPerMonth, 'day')} a month`);
        }
      }
      return { ...base, days };
    }

    if (b.kind === 'TOUR') {
      if (policy.tourOn === false) throw new ForbiddenException('On tour requests are switched off for your company');
      const days = workingDaysIn(b.fromDay, toDay, shift.days);
      if (days <= 0) throw new BadRequestException('These days are not working days');
      for (const o of others) {
        if (['LEAVE', 'WFH', 'TOUR'].includes(o.kind) && daysOverlap(o, range) && !(o.kind === 'LEAVE' && o.half)) throw new ConflictException(`You already have ${this.label(o, policy).toLowerCase()} for ${requestDaysLabel(o.fromDay, o.toDay)}`);
      }
      return { ...base, days };
    }

    if (b.kind === 'ON_DUTY' || b.kind === 'CORRECTION') {
      const correction = b.kind === 'CORRECTION';
      // An admin may enter on duty even when staff can't ask for it (e.g. approving work before the shift).
      if (correction ? policy.correctionOn === false : policy.onDutyOn === false && !opts.byAdmin) throw new ForbiddenException(`${REQUEST_KIND_LABELS[b.kind]} requests are switched off for your company`);
      const fromMin = b.fromMin ?? null;
      const toMin = b.toMin ?? null;
      if (fromMin === null || toMin === null || !Number.isInteger(fromMin) || !Number.isInteger(toMin) || fromMin < 0 || toMin > 1440 || toMin <= fromMin) throw new BadRequestException(correction ? 'Choose the time you came in and left' : 'Choose the time from and to');
      if (correction && b.fromDay > opts.today) throw new BadRequestException('A correction is for today or a past day');
      for (const o of others) {
        if (!daysOverlap(o, range)) continue;
        if (o.kind === 'LEAVE' && !o.half) throw new ConflictException(`You already have ${this.label(o, policy).toLowerCase()} that day`);
        if (correction && o.kind === 'CORRECTION') throw new ConflictException('You already asked to correct this day');
        if (!correction && o.kind === 'ON_DUTY' && o.fromMin !== null && o.toMin !== null && o.fromMin < toMin && fromMin < o.toMin) throw new ConflictException(`You already have on duty ${hhmm(o.fromMin)}–${hhmm(o.toMin)} that day`);
      }
      if (correction && !opts.byAdmin) {
        const max = policy.correctionMaxPerMonth ?? 3;
        const month = b.fromDay.slice(0, 7);
        const count = others.filter((o) => o.kind === 'CORRECTION' && o.fromDay.startsWith(month)).length;
        if (count >= max) throw new BadRequestException(max ? `You can ask for ${plural(max, 'correction')} a month` : 'Corrections are not allowed');
      }
      return { ...base, fromMin, toMin };
    }

    // PERMISSION
    if (!policy.permissionOn) throw new ForbiddenException('Permission requests are switched off for your company');
    const fromMin = b.fromMin ?? null;
    const toMin = b.toMin ?? null;
    if (fromMin === null || toMin === null || !Number.isInteger(fromMin) || !Number.isInteger(toMin) || fromMin < 0 || toMin > 1440 || toMin <= fromMin) throw new BadRequestException('Choose the time from and to');
    if (toMin - fromMin > policy.permissionMaxMin) throw new BadRequestException(`A permission can be ${policy.permissionMaxMin} minutes at most`);
    if (!workingDaysIn(b.fromDay, b.fromDay, shift.days)) throw new BadRequestException('This day is not a working day');
    if (fromMin >= shift.endMin || toMin <= shift.startMin) throw new BadRequestException(`Choose a time within your shift (${hhmm(shift.startMin)}–${hhmm(shift.endMin)})`);
    for (const o of others) {
      if (!daysOverlap(o, range)) continue;
      if (o.kind === 'LEAVE' && !o.half) throw new ConflictException(`You already have ${this.label(o, policy).toLowerCase()} that day`);
      if (o.kind === 'PERMISSION' && o.fromMin !== null && o.toMin !== null && o.fromMin < toMin && fromMin < o.toMin) throw new ConflictException(`You already have permission ${hhmm(o.fromMin)}–${hhmm(o.toMin)} that day`);
    }
    if (!opts.byAdmin) {
      const month = b.fromDay.slice(0, 7);
      const count = others.filter((o) => o.kind === 'PERMISSION' && o.fromDay.startsWith(month)).length;
      if (count >= policy.permissionMaxPerMonth) throw new BadRequestException(policy.permissionMaxPerMonth ? `You can ask for permission ${plural(policy.permissionMaxPerMonth, 'time')} a month` : 'Permission is not allowed');
    }
    return { ...base, fromMin, toMin };
  }

  /** Allowed (yearly days + adjustments), used (approved) and pending days of one leave type in a leave year. */
  private async balance(objectId: string, leaveTypeId: string, year: LeaveYear, perYear: number, excludeId?: string) {
    const [reqs, adj] = await Promise.all([
      this.prisma.attendanceRequest.findMany({ where: { objectId, kind: 'LEAVE', leaveTypeId, status: { in: OPEN }, fromDay: { gte: year.from, lte: year.to } }, select: { id: true, status: true, days: true } }),
      this.prisma.leaveAdjustment.aggregate({ where: { objectId, leaveTypeId, yearStart: year.from }, _sum: { days: true } }),
    ]);
    const mine = reqs.filter((r) => r.id !== excludeId);
    return {
      allowed: perYear + (adj._sum.days ?? 0),
      used: mine.filter((r) => r.status === 'APPROVED').reduce((n, r) => n + r.days, 0),
      pending: mine.filter((r) => r.status === 'PENDING').reduce((n, r) => n + r.days, 0),
    };
  }

  /** Every leave type's balance for a set of people in the leave year of `day`. */
  private async balancesOf(objectIds: string[], policy: AttendanceRequestPolicy, day: string): Promise<{ year: LeaveYear; byPerson: Map<string, LeaveBalanceDto[]> }> {
    const year = leaveYearOf(day, policy.leaveYearStartMonth);
    const [reqs, adj] = objectIds.length
      ? await Promise.all([
          this.prisma.attendanceRequest.findMany({ where: { objectId: { in: objectIds }, kind: 'LEAVE', status: { in: OPEN }, fromDay: { gte: year.from, lte: year.to } }, select: { objectId: true, leaveTypeId: true, status: true, days: true } }),
          this.prisma.leaveAdjustment.groupBy({ by: ['objectId', 'leaveTypeId'], where: { objectId: { in: objectIds }, yearStart: year.from }, _sum: { days: true } }),
        ])
      : [[], []];
    const byPerson = new Map<string, LeaveBalanceDto[]>();
    for (const id of objectIds) {
      byPerson.set(
        id,
        policy.leaveTypes
          .filter((t) => t.active || reqs.some((r) => r.objectId === id && r.leaveTypeId === t.id))
          .map((t) => {
            const mine = reqs.filter((r) => r.objectId === id && r.leaveTypeId === t.id);
            const adjusted = adj.find((a) => a.objectId === id && a.leaveTypeId === t.id)?._sum.days ?? 0;
            const used = mine.filter((r) => r.status === 'APPROVED').reduce((n, r) => n + r.days, 0);
            const pending = mine.filter((r) => r.status === 'PENDING').reduce((n, r) => n + r.days, 0);
            return { leaveTypeId: t.id, name: t.name, code: t.code, paid: t.paid, perYear: t.daysPerYear, adjusted, used, pending, left: t.daysPerYear === null ? null : t.daysPerYear + adjusted - used };
          }),
      );
    }
    return { year, byPerson };
  }

  // ───────────── admin ─────────────

  private async scoped(ctx: AuthContext): Promise<Map<string, Person>> {
    return new Map((await this.attendance.staffOf(ctx.companyId, ctx)).map((p) => [p.id, p]));
  }

  async list(ctx: AuthContext, q: { status?: AttendanceRequestStatus; from?: string; to?: string; objectId?: string; kind?: AttendanceRequestKind }): Promise<AttendanceRequestDto[]> {
    const s = await this.attendance.settings(ctx.companyId);
    const people = await this.scoped(ctx);
    const ids = q.objectId ? (people.has(q.objectId) ? [q.objectId] : []) : [...people.keys()];
    if (!ids.length) return [];
    const rows = await this.prisma.attendanceRequest.findMany({
      where: {
        companyId: ctx.companyId,
        objectId: { in: ids },
        ...(q.status ? { status: q.status } : {}),
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.from && isDayKey(q.from) ? { toDay: { gte: q.from } } : {}),
        ...(q.to && isDayKey(q.to) ? { fromDay: { lte: q.to } } : {}),
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    });
    return this.toDtos(rows, this.policy(s), new Map([...people.values()].map((p) => [p.id, p.name])));
  }

  /** An admin enters a request for someone: approved at once. */
  async create(ctx: AuthContext, b: RequestBody, now = Date.now()): Promise<AttendanceRequestDto> {
    const s = await this.attendance.settings(ctx.companyId);
    const p = b.objectId ? (await this.scoped(ctx)).get(b.objectId) : undefined;
    if (!p) throw new NotFoundException('Staff member not found');
    const today = localDayKey(now, await this.attendance.timezone(ctx.companyId));
    const data = await this.check(s, p, b, { byAdmin: true, today });
    const row = await this.prisma.attendanceRequest.create({ data: { ...data, companyId: ctx.companyId, objectId: p.id, status: 'APPROVED', createdById: ctx.userId, decidedById: ctx.userId, decidedAt: new Date(now) } });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'AttendanceRequest', entityId: row.id, after: row });
    await this.attendance.reworkSavedDays(ctx.companyId, p.id, row.fromDay, row.toDay, now);
    return (await this.toDtos([row], this.policy(s), new Map([[p.id, p.name]])))[0];
  }

  private async mine(ctx: AuthContext, id: string): Promise<{ row: AttendanceRequest; p: Person; s: AttendanceSettingsDto }> {
    const row = await this.prisma.attendanceRequest.findFirst({ where: { id, companyId: ctx.companyId } });
    const p = row ? (await this.scoped(ctx)).get(row.objectId) : undefined;
    if (!row || !p) throw new NotFoundException('Request not found');
    return { row, p, s: await this.attendance.settings(ctx.companyId) };
  }

  async decide(ctx: AuthContext, id: string, b: { approve: boolean; note?: string }, now = Date.now()): Promise<AttendanceRequestDto> {
    const { row, p, s } = await this.mine(ctx, id);
    if (row.status !== 'PENDING') throw new ConflictException('This request was already decided');
    if (b.approve) {
      // Things may have changed since it was asked (another approval, a smaller balance): check again.
      const today = localDayKey(now, await this.attendance.timezone(ctx.companyId));
      await this.check(s, p, { ...row, kind: row.kind as AttendanceRequestKind, half: row.half as LeaveHalf | null }, { byAdmin: true, today, excludeId: row.id });
    }
    const note = b.note?.trim() || null;
    const updated = await this.prisma.attendanceRequest.update({ where: { id }, data: { status: b.approve ? 'APPROVED' : 'REJECTED', decidedById: ctx.userId, decidedAt: new Date(now), decisionNote: note, phoneNotifiedAt: null } });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'AttendanceRequest', entityId: id, before: { status: row.status }, after: { status: updated.status, note } });
    if (b.approve) await this.attendance.reworkSavedDays(ctx.companyId, p.id, row.fromDay, row.toDay, now);
    if (this.push) {
      const what = this.label(row, this.policy(s));
      const days = row.toDay && row.toDay !== row.fromDay ? `${row.fromDay} to ${row.toDay}` : row.fromDay;
      void this.push.toPeople([p.id], `${what} ${b.approve ? 'approved' : 'not approved'}`, `${days}${note ? ` · ${note}` : ''}`, { screen: 'requests' });
    }
    return (await this.toDtos([updated], this.policy(s), new Map([[p.id, p.name]])))[0];
  }

  /** Cancels a pending or approved request (e.g. leave not taken after all). */
  async cancel(ctx: AuthContext, id: string, b: { note?: string }, now = Date.now()): Promise<AttendanceRequestDto> {
    const { row, p, s } = await this.mine(ctx, id);
    if (!OPEN.includes(row.status as AttendanceRequestStatus)) throw new ConflictException('This request is already closed');
    const note = b.note?.trim() || null;
    const updated = await this.prisma.attendanceRequest.update({ where: { id }, data: { status: 'CANCELLED', decidedById: ctx.userId, decidedAt: new Date(now), decisionNote: note } });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'AttendanceRequest', entityId: id, before: { status: row.status }, after: { status: 'CANCELLED', note } });
    if (row.status === 'APPROVED') await this.attendance.reworkSavedDays(ctx.companyId, p.id, row.fromDay, row.toDay, now);
    return (await this.toDtos([updated], this.policy(s), new Map([[p.id, p.name]])))[0];
  }

  async balances(ctx: AuthContext, q: { objectId?: string; day?: string }, now = Date.now()): Promise<PersonLeaveBalancesDto[]> {
    const s = await this.attendance.settings(ctx.companyId);
    const people = [...(await this.scoped(ctx)).values()].filter((p) => !q.objectId || p.id === q.objectId);
    const day = q.day && isDayKey(q.day) ? q.day : localDayKey(now, await this.attendance.timezone(ctx.companyId));
    const { year, byPerson } = await this.balancesOf(people.map((p) => p.id), this.policy(s), day);
    return people.map((p) => ({ objectId: p.id, name: p.name, year, balances: byPerson.get(p.id) ?? [] }));
  }

  /** Adds (or takes off) leave days for one person in the leave year of `day`. */
  async adjust(ctx: AuthContext, b: { objectId: string; leaveTypeId: string; days: number; note?: string; day?: string }, now = Date.now()): Promise<PersonLeaveBalancesDto> {
    const s = await this.attendance.settings(ctx.companyId);
    const policy = this.policy(s);
    const p = (await this.scoped(ctx)).get(b.objectId);
    if (!p) throw new NotFoundException('Staff member not found');
    const type = policy.leaveTypes.find((t) => t.id === b.leaveTypeId);
    if (!type) throw new BadRequestException('Choose a leave type');
    if (type.daysPerYear === null) throw new BadRequestException(`${type.name} has no limit, so it has no balance to change`);
    if (!Number.isFinite(b.days) || b.days === 0 || Math.abs(b.days) > 366 || (b.days * 2) % 1 !== 0) throw new BadRequestException('Enter the days to add or take off (half days allowed)');
    const day = b.day && isDayKey(b.day) ? b.day : localDayKey(now, await this.attendance.timezone(ctx.companyId));
    const year = leaveYearOf(day, policy.leaveYearStartMonth);
    const note = b.note?.trim() || null;
    const row = await this.prisma.leaveAdjustment.create({ data: { companyId: ctx.companyId, objectId: p.id, leaveTypeId: type.id, yearStart: year.from, days: b.days, note, createdById: ctx.userId } });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'LeaveAdjustment', entityId: row.id, after: row });
    return (await this.balances(ctx, { objectId: p.id, day }, now))[0];
  }

  async adjustments(ctx: AuthContext, objectId: string): Promise<{ id: string; leaveTypeId: string; yearStart: string; days: number; note: string | null; createdAt: string; by: string | null }[]> {
    if (!(await this.scoped(ctx)).has(objectId)) throw new NotFoundException('Staff member not found');
    const rows = await this.prisma.leaveAdjustment.findMany({ where: { objectId, companyId: ctx.companyId }, orderBy: { createdAt: 'desc' }, take: 200 });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.createdById).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
    const name = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({ id: r.id, leaveTypeId: r.leaveTypeId, yearStart: r.yearStart, days: r.days, note: r.note, createdAt: r.createdAt.toISOString(), by: r.createdById ? (name.get(r.createdById) ?? null) : null }));
  }

  // ───────────── the employee's phone ─────────────

  private async phone(deviceId: string) {
    const c = await this.attendance.phonePerson(deviceId);
    if (!c) throw new NotFoundException('Attendance is off for this phone');
    return c;
  }

  async phoneList(deviceId: string): Promise<PhoneRequestsDto> {
    const c = await this.attendance.phonePerson(deviceId);
    if (!c) return { enabled: false, today: new Date().toISOString().slice(0, 10), leaveOn: false, wfhOn: false, permissionOn: false, onDutyOn: false, tourOn: false, correctionOn: false, correctionMaxPerMonth: 0, permissionMaxMin: 0, permissionMaxPerMonth: 0, backDays: 0, leaveTypes: [], year: null, balances: [], requests: [] };
    const policy = this.policy(c.s);
    const [rows, bal] = await Promise.all([
      this.prisma.attendanceRequest.findMany({ where: { objectId: c.p.id, toDay: { gte: addDays(c.day, -92) } }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.balancesOf([c.p.id], policy, c.day),
    ]);
    const balances = bal.byPerson.get(c.p.id) ?? [];
    return {
      enabled: true,
      today: c.day,
      leaveOn: policy.leaveOn,
      wfhOn: policy.wfhOn,
      permissionOn: policy.permissionOn,
      permissionMaxMin: policy.permissionMaxMin,
      permissionMaxPerMonth: policy.permissionMaxPerMonth,
      backDays: policy.backDays,
      onDutyOn: policy.onDutyOn !== false,
      tourOn: policy.tourOn !== false,
      correctionOn: policy.correctionOn !== false,
      correctionMaxPerMonth: policy.correctionMaxPerMonth ?? 3,
      leaveTypes: policy.leaveOn ? policy.leaveTypes.filter((t) => t.active).map((t) => ({ ...t, left: balances.find((x) => x.leaveTypeId === t.id)?.left ?? null })) : [],
      year: bal.year,
      balances,
      requests: await this.toDtos(rows, policy, new Map([[c.p.id, c.p.name]])),
    };
  }

  /** A request from the Tracker app: waits for the company admin, who gets a "Staff request" alert. */
  async phoneCreate(deviceId: string, b: RequestBody): Promise<PhoneRequestsDto> {
    const c = await this.phone(deviceId);
    const data = await this.check(c.s, c.p, b, { byAdmin: false, today: c.day });
    const row = await this.prisma.attendanceRequest.create({ data: { ...data, companyId: c.companyId, objectId: c.p.id, status: 'PENDING' } });
    const policy = this.policy(c.s);
    const what = this.label(row, policy);
    const when = row.fromMin !== null && row.toMin !== null ? `${requestDaysLabel(row.fromDay, row.toDay)} ${hhmm(row.fromMin)}–${hhmm(row.toMin)}` : `${requestDaysLabel(row.fromDay, row.toDay)}${row.half ? (row.half === 'FIRST' ? ' (first half)' : ' (second half)') : ''}${row.days >= 1 ? `, ${plural(row.days, 'day')}` : ''}`;
    await this.attendance.raiseFor(c.companyId, c.p, 'ATTENDANCE_REQUEST', `Asks for ${what.toLowerCase()}: ${when}${row.reason ? `. Reason: ${row.reason}` : ''}`, c.now).catch(() => undefined);
    return this.phoneList(deviceId);
  }

  /** The employee takes a request back: while it waits, or an approved one that hasn't started yet. */
  async phoneCancel(deviceId: string, id: string): Promise<PhoneRequestsDto> {
    const c = await this.phone(deviceId);
    const row = await this.prisma.attendanceRequest.findFirst({ where: { id, objectId: c.p.id } });
    if (!row) throw new NotFoundException('Request not found');
    const ok = row.status === 'PENDING' || (row.status === 'APPROVED' && row.fromDay > c.day);
    if (!ok) throw new ConflictException(row.status === 'APPROVED' ? 'Ask your administrator to cancel it' : 'This request is already closed');
    await this.prisma.attendanceRequest.update({ where: { id }, data: { status: 'CANCELLED', decidedAt: new Date(c.now), decisionNote: 'Cancelled by the employee' } });
    return this.phoneList(deviceId);
  }
}
