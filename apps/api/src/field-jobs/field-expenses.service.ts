import { BadRequestException, ConflictException, Injectable, NotFoundException, StreamableFile } from '@nestjs/common';
import type { Prisma, StaffExpense } from '@prisma/client';
import {
  STAFF_EXPENSE_CATEGORIES,
  STAFF_EXPENSE_CATEGORY_LABELS,
  STAFF_EXPENSE_MAX_RUPEES,
  type PhoneStaffExpensesDto,
  type StaffExpenseCategory,
  type StaffExpenseDto,
  type StaffExpenseFlag,
  type StaffExpensePayMethod,
  type StaffExpenseStatus,
  type StaffExpenseSummaryDto,
  type StaffExpenseSummaryRowDto,
} from '@veetracer/shared';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import sharp from 'sharp';
import { AuthContext } from '../access/auth-context';
import { AttendanceService } from '../attendance/attendance.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, isDayKey } from '../summarizer/tz';
import { FIELD_JOBS_DIR, FieldJobsService } from './field-jobs.service';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const rupees = (paise: number) => Math.round(paise) / 100;

/** Fields to set with a single decision: approval and payment are remembered separately. */
export function stamps(status: StaffExpenseStatus, row: Pick<StaffExpense, 'approvedById' | 'approvedAt'>, userId: string, method: StaffExpensePayMethod | null, ref: string | null): Prisma.StaffExpenseUpdateInput {
  const now = new Date();
  if (status === 'PENDING' || status === 'REJECTED') return { approvedById: null, approvedAt: null, paidById: null, paidAt: null, payMethod: null, payRef: null };
  if (status === 'APPROVED') return { approvedById: userId, approvedAt: now, paidById: null, paidAt: null, payMethod: null, payRef: null };
  return { approvedById: row.approvedById ?? userId, approvedAt: row.approvedAt ?? now, paidById: userId, paidAt: now, payMethod: method ?? 'CASH', payRef: (ref ?? '').trim().slice(0, 100) || null };
}

type Near = Pick<StaffExpense, 'id' | 'objectId' | 'day' | 'category' | 'amountPaise'>;

/** Warnings for the admin: no bill, sent more than 2 days after the day, or the same amount for the same thing within 3 days. */
export function expenseFlags(r: Pick<StaffExpense, 'id' | 'objectId' | 'day' | 'category' | 'amountPaise' | 'photoPath' | 'createdAt'>, near: Near[]): StaffExpenseFlag[] {
  const f: StaffExpenseFlag[] = [];
  if (!r.photoPath) f.push('NO_BILL');
  // createdAt in India time (claims are day-based; +5:30 is close enough for a warning).
  const sentDay = new Date(r.createdAt.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  if (sentDay > addDays(r.day, 2)) f.push('LATE');
  if (near.some((n) => n.id !== r.id && n.objectId === r.objectId && n.category === r.category && n.amountPaise === r.amountPaise && n.day >= addDays(r.day, -3) && n.day <= addDays(r.day, 3))) f.push('REPEAT');
  return f;
}

/**
 * Staff expense claims (field jobs add-on): staff send food / fuel / parking / stay … bills from the Tracker with a
 * photo; the admin approves, rejects or marks them paid. Approved and paid amounts go into the payroll export.
 */
@Injectable()
export class FieldExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: FieldJobsService,
    private readonly attendance: AttendanceService,
    private readonly audit: AuditService,
  ) {}

  // ───────────── phone ─────────────

  async phoneList(deviceId: string, month?: string): Promise<PhoneStaffExpensesDto> {
    const p = await this.jobs.claimsPhoneContext(deviceId);
    const m = month && MONTH.test(month) ? month : (p?.day ?? new Date().toISOString()).slice(0, 7);
    if (!p) return { enabled: false, month: m, claims: [], totals: { pending: 0, approved: 0, paid: 0, rejected: 0 } };
    const rows = await this.prisma.staffExpense.findMany({ where: { companyId: p.companyId, objectId: p.objectId, day: { gte: `${m}-01`, lte: `${m}-31` } }, orderBy: [{ day: 'desc' }, { createdAt: 'desc' }], take: 500 });
    const claims = await this.dtos(rows);
    const sum = (s: StaffExpenseStatus) => Math.round(claims.filter((c) => c.status === s).reduce((n, c) => n + c.amount, 0) * 100) / 100;
    return { enabled: true, month: m, claims, totals: { pending: sum('PENDING'), approved: sum('APPROVED'), paid: sum('PAID'), rejected: sum('REJECTED') } };
  }

  /** The staff member's last 12 months: claimed, paid and still pending per month (rejected claims left out). */
  async phoneHistory(deviceId: string): Promise<{ enabled: boolean; months: { month: string; count: number; claimed: number; paid: number; pending: number }[]; yearClaimed: number; pending: number }> {
    const p = await this.jobs.claimsPhoneContext(deviceId);
    if (!p) return { enabled: false, months: [], yearClaimed: 0, pending: 0 };
    const [y, mo] = p.day.slice(0, 7).split('-').map(Number);
    const first = new Date(Date.UTC(y, mo - 12, 1)).toISOString().slice(0, 7);
    const rows = await this.prisma.staffExpense.findMany({ where: { companyId: p.companyId, objectId: p.objectId, day: { gte: `${first}-01` }, status: { not: 'REJECTED' } }, select: { day: true, amountPaise: true, status: true }, take: 5000 });
    const by = new Map<string, { month: string; count: number; claimed: number; paid: number; pending: number }>();
    for (const r of rows) {
      const m = r.day.slice(0, 7);
      const e = by.get(m) ?? { month: m, count: 0, claimed: 0, paid: 0, pending: 0 };
      e.count += 1;
      e.claimed += r.amountPaise;
      if (r.status === 'PAID') e.paid += r.amountPaise;
      else e.pending += r.amountPaise;
      by.set(m, e);
    }
    const rupees = (n: number) => Math.round(n) / 100;
    const months = [...by.values()].sort((a, b) => b.month.localeCompare(a.month)).map((e) => ({ ...e, claimed: rupees(e.claimed), paid: rupees(e.paid), pending: rupees(e.pending) }));
    // "This year" = the Indian financial year (April–March) the phone's today falls in.
    const fyStart = mo >= 4 ? `${y}-04` : `${y - 1}-04`;
    return { enabled: true, months, yearClaimed: Math.round(months.filter((e) => e.month >= fyStart).reduce((n, e) => n + e.claimed, 0) * 100) / 100, pending: Math.round(months.reduce((n, e) => n + e.pending, 0) * 100) / 100 };
  }

  async phoneCreate(deviceId: string, b: { day?: string | null; category: string; amount: number; note?: string | null; jobId?: string | null; lat?: number | null; lng?: number | null }, file?: { buffer: Buffer }): Promise<PhoneStaffExpensesDto> {
    const p = await this.jobs.claimsPhoneContext(deviceId);
    if (!p) throw new BadRequestException('Expense claims are not switched on for your company');
    if (!(STAFF_EXPENSE_CATEGORIES as readonly string[]).includes(b.category)) throw new BadRequestException('Choose what the money was for');
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > STAFF_EXPENSE_MAX_RUPEES) throw new BadRequestException(`Enter an amount up to ₹${STAFF_EXPENSE_MAX_RUPEES.toLocaleString('en-IN')}`);
    const day = b.day && isDayKey(b.day) ? b.day : p.day;
    if (day > p.day || day < addDays(p.day, -45)) throw new BadRequestException('Claims can be for the last 45 days only');
    let jobId: string | null = null;
    if (b.jobId) {
      const job = await this.prisma.fieldJob.findFirst({ where: { id: b.jobId, companyId: p.companyId, assigneeId: p.objectId }, select: { id: true } });
      jobId = job?.id ?? null;
    }
    const id = randomUUID();
    let photoPath: string | null = null;
    if (file?.buffer?.length) {
      if (file.buffer.length > 12 * 1024 * 1024) throw new BadRequestException('The photo is too large');
      let jpeg: Buffer;
      try {
        jpeg = await sharp(file.buffer, { failOn: 'error', limitInputPixels: 50_000_000 }).rotate().flatten({ background: '#ffffff' }).resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
      } catch {
        throw new BadRequestException('Not a valid image');
      }
      const rel = join(p.companyId, 'expenses', `${id}.jpg`);
      await mkdir(join(FIELD_JOBS_DIR, p.companyId, 'expenses'), { recursive: true });
      await writeFile(join(FIELD_JOBS_DIR, rel), jpeg);
      photoPath = rel;
    }
    const note = (b.note ?? '').trim().slice(0, 500) || null;
    await this.prisma.staffExpense.create({ data: { id, companyId: p.companyId, objectId: p.objectId, day, category: b.category, amountPaise: Math.round(amount * 100), note, jobId, photoPath, lat: b.lat ?? null, lng: b.lng ?? null } });
    const person = await this.jobs.staffOf(p.companyId, p.objectId).catch(() => null);
    if (person) await this.attendance.raiseFor(p.companyId, person, 'FIELD_JOB', `Expense claim ₹${amount.toLocaleString('en-IN')} for ${STAFF_EXPENSE_CATEGORY_LABELS[b.category as StaffExpenseCategory].toLowerCase()}${note ? `: ${note}` : ''}`).catch(() => undefined);
    return this.phoneList(deviceId, day.slice(0, 7));
  }

  /** Staff take back a claim the admin has not decided yet. */
  async phoneRemove(deviceId: string, id: string): Promise<PhoneStaffExpensesDto> {
    const p = await this.jobs.claimsPhoneContext(deviceId);
    if (!p) throw new BadRequestException('Expense claims are not switched on for your company');
    const row = await this.prisma.staffExpense.findFirst({ where: { id, companyId: p.companyId, objectId: p.objectId } });
    if (!row) throw new NotFoundException('Claim not found');
    if (row.status !== 'PENDING') throw new ConflictException('This claim is already decided');
    await this.prisma.staffExpense.delete({ where: { id } });
    if (row.photoPath) await rm(join(FIELD_JOBS_DIR, row.photoPath), { force: true }).catch(() => undefined);
    return this.phoneList(deviceId, row.day.slice(0, 7));
  }

  async phonePhoto(deviceId: string, id: string): Promise<StreamableFile> {
    const p = await this.jobs.claimsPhoneContext(deviceId);
    const row = p ? await this.prisma.staffExpense.findFirst({ where: { id, companyId: p.companyId, objectId: p.objectId } }) : null;
    return this.photo(row);
  }

  // ───────────── admin ─────────────

  async list(ctx: AuthContext, q: { from: string; to: string; status?: string; objectId?: string }): Promise<StaffExpenseDto[]> {
    if (!isDayKey(q.from) || !isDayKey(q.to) || q.to < q.from) throw new BadRequestException('Choose a valid period');
    const where: Prisma.StaffExpenseWhereInput = { companyId: ctx.companyId, day: { gte: q.from, lte: q.to } };
    if (q.status && ['PENDING', 'APPROVED', 'REJECTED', 'PAID'].includes(q.status)) where.status = q.status;
    if (q.objectId) where.objectId = q.objectId;
    if (ctx.dataScope !== 'COMPANY') where.objectId = q.objectId && ctx.objectIds.includes(q.objectId) ? q.objectId : { in: ctx.objectIds };
    const rows = await this.prisma.staffExpense.findMany({ where, orderBy: [{ status: 'asc' }, { day: 'desc' }, { createdAt: 'desc' }], take: 5000 });
    return this.dtos(rows);
  }

  async decide(ctx: AuthContext, id: string, b: { status: 'APPROVED' | 'REJECTED' | 'PAID' | 'PENDING'; note?: string | null; amount?: number | null; method?: StaffExpensePayMethod | null; ref?: string | null }): Promise<StaffExpenseDto> {
    const row = await this.own(ctx, id);
    if (b.status === 'REJECTED' && !(b.note ?? '').trim()) throw new BadRequestException('Tell the staff member why');
    const data: Prisma.StaffExpenseUpdateInput = { status: b.status, decisionNote: (b.note ?? '').trim().slice(0, 300) || null, decidedById: b.status === 'PENDING' ? null : ctx.userId, decidedAt: b.status === 'PENDING' ? null : new Date(), ...stamps(b.status, row, ctx.userId, b.method ?? null, b.ref ?? null) };
    // The admin may approve a smaller amount (e.g. above the company limit).
    if (b.amount != null) {
      if (!Number.isFinite(b.amount) || b.amount <= 0 || b.amount > STAFF_EXPENSE_MAX_RUPEES) throw new BadRequestException('Enter a valid amount');
      data.amountPaise = Math.round(b.amount * 100);
    }
    const updated = await this.prisma.staffExpense.update({ where: { id }, data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'StaffExpense', entityId: id, before: { status: row.status, amount: rupees(row.amountPaise) }, after: { status: updated.status, amount: rupees(updated.amountPaise), note: updated.decisionNote } });
    return (await this.dtos([updated]))[0];
  }

  /** Approve or reject many waiting claims at once. Claims already decided are skipped. */
  async bulk(ctx: AuthContext, b: { ids: string[]; status: 'APPROVED' | 'REJECTED'; note?: string | null }): Promise<{ done: number; skipped: number }> {
    const note = (b.note ?? '').trim().slice(0, 300) || null;
    if (b.status === 'REJECTED' && !note) throw new BadRequestException('Tell the staff members why');
    const ids = [...new Set(b.ids)].slice(0, 500);
    const rows = await this.prisma.staffExpense.findMany({ where: { id: { in: ids }, companyId: ctx.companyId, status: 'PENDING', ...(ctx.dataScope !== 'COMPANY' ? { objectId: { in: ctx.objectIds } } : {}) }, select: { id: true } });
    if (!rows.length) return { done: 0, skipped: ids.length };
    const now = new Date();
    await this.prisma.staffExpense.updateMany({ where: { id: { in: rows.map((r) => r.id) }, status: 'PENDING' }, data: { status: b.status, decisionNote: note, decidedById: ctx.userId, decidedAt: now, ...(b.status === 'APPROVED' ? { approvedById: ctx.userId, approvedAt: now } : {}) } });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'StaffExpense', entityId: rows[0].id, after: { bulk: b.status, ids: rows.map((r) => r.id), note } });
    return { done: rows.length, skipped: ids.length - rows.length };
  }

  /** Mark a person's approved claims as paid in one go (or only the given ids). */
  async pay(ctx: AuthContext, b: { objectId: string; from: string; to: string; ids?: string[] | null; method: StaffExpensePayMethod; ref?: string | null }): Promise<{ done: number; amount: number }> {
    if (!isDayKey(b.from) || !isDayKey(b.to) || b.to < b.from) throw new BadRequestException('Choose a valid period');
    if (ctx.dataScope !== 'COMPANY' && !ctx.objectIds.includes(b.objectId)) throw new NotFoundException('Staff member not found');
    const where: Prisma.StaffExpenseWhereInput = { companyId: ctx.companyId, objectId: b.objectId, status: 'APPROVED', day: { gte: b.from, lte: b.to }, ...(b.ids?.length ? { id: { in: b.ids } } : {}) };
    const rows = await this.prisma.staffExpense.findMany({ where, select: { id: true, amountPaise: true } });
    if (!rows.length) throw new BadRequestException('Nothing approved to pay');
    const now = new Date();
    const ref = (b.ref ?? '').trim().slice(0, 100) || null;
    await this.prisma.staffExpense.updateMany({ where: { id: { in: rows.map((r) => r.id) }, status: 'APPROVED' }, data: { status: 'PAID', decidedById: ctx.userId, decidedAt: now, paidById: ctx.userId, paidAt: now, payMethod: b.method, payRef: ref } });
    const amount = rupees(rows.reduce((n, r) => n + r.amountPaise, 0));
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'StaffExpense', entityId: rows[0].id, after: { paid: rows.map((r) => r.id), amount, method: b.method, ref } });
    return { done: rows.length, amount };
  }

  /** One row per staff member for a period: claimed, waiting, to pay, paid, rejected (rupees). */
  async summary(ctx: AuthContext, q: { from: string; to: string }): Promise<StaffExpenseSummaryDto> {
    if (!isDayKey(q.from) || !isDayKey(q.to) || q.to < q.from) throw new BadRequestException('Choose a valid period');
    const where: Prisma.StaffExpenseWhereInput = { companyId: ctx.companyId, day: { gte: q.from, lte: q.to }, ...(ctx.dataScope !== 'COMPANY' ? { objectId: { in: ctx.objectIds } } : {}) };
    const g = await this.prisma.staffExpense.groupBy({ by: ['objectId', 'status'], where, _sum: { amountPaise: true }, _count: { _all: true } });
    const objs = await this.prisma.trackedObject.findMany({ where: { id: { in: [...new Set(g.map((x) => x.objectId))] } }, select: { id: true, name: true } });
    const nm = new Map(objs.map((o) => [o.id, o.name]));
    const by = new Map<string, StaffExpenseSummaryRowDto>();
    const zero = () => ({ claims: 0, claimed: 0, pending: 0, toPay: 0, paid: 0, rejected: 0 });
    const totals = zero();
    for (const x of g) {
      const r = by.get(x.objectId) ?? { objectId: x.objectId, name: nm.get(x.objectId) ?? null, ...zero() };
      const amt = x._sum.amountPaise ?? 0;
      for (const t of [r, totals]) {
        t.claims += x._count._all;
        if (x.status === 'REJECTED') t.rejected += amt;
        else t.claimed += amt;
        if (x.status === 'PENDING') t.pending += amt;
        if (x.status === 'APPROVED') t.toPay += amt;
        if (x.status === 'PAID') t.paid += amt;
      }
      by.set(x.objectId, r);
    }
    const money = <T extends ReturnType<typeof zero>>(t: T): T => ({ ...t, claimed: rupees(t.claimed), pending: rupees(t.pending), toPay: rupees(t.toPay), paid: rupees(t.paid), rejected: rupees(t.rejected) });
    const rows = [...by.values()].map(money).sort((a, b) => b.toPay + b.pending - (a.toPay + a.pending) || (a.name ?? '').localeCompare(b.name ?? ''));
    return { rows, totals: money(totals) };
  }

  async photoFor(ctx: AuthContext, id: string): Promise<StreamableFile> {
    return this.photo(await this.own(ctx, id));
  }

  /** Approved + paid claims per person for a period (payroll export). Rupees. */
  async approvedTotals(companyId: string, objectIds: string[], from: string, to: string): Promise<Map<string, number>> {
    if (!objectIds.length) return new Map();
    const rows = await this.prisma.staffExpense.groupBy({ by: ['objectId'], where: { companyId, objectId: { in: objectIds }, day: { gte: from, lte: to }, status: { in: ['APPROVED', 'PAID'] } }, _sum: { amountPaise: true } });
    return new Map(rows.map((r) => [r.objectId, rupees(r._sum.amountPaise ?? 0)]));
  }

  private async own(ctx: AuthContext, id: string): Promise<StaffExpense> {
    const row = await this.prisma.staffExpense.findFirst({ where: { id, companyId: ctx.companyId, ...(ctx.dataScope !== 'COMPANY' ? { objectId: { in: ctx.objectIds } } : {}) } });
    if (!row) throw new NotFoundException('Claim not found');
    return row;
  }

  private photo(row: StaffExpense | null): StreamableFile {
    if (!row?.photoPath) throw new NotFoundException('No bill photo');
    return new StreamableFile(createReadStream(join(FIELD_JOBS_DIR, row.photoPath)), { type: 'image/jpeg' });
  }

  private async dtos(rows: StaffExpense[]): Promise<StaffExpenseDto[]> {
    const objIds = [...new Set(rows.map((r) => r.objectId))];
    const userIds = [...new Set(rows.flatMap((r) => [r.decidedById, r.approvedById, r.paidById]).filter((x): x is string => !!x))];
    // Neighbouring claims (±3 days) of the same people, to spot repeats.
    const days = rows.map((r) => r.day).sort();
    const near = rows.length
      ? await this.prisma.staffExpense.findMany({ where: { objectId: { in: objIds }, day: { gte: addDays(days[0], -3), lte: addDays(days[days.length - 1], 3) }, status: { not: 'REJECTED' } }, select: { id: true, objectId: true, day: true, category: true, amountPaise: true } })
      : [];
    const jobIds = [...new Set(rows.map((r) => r.jobId).filter((x): x is string => !!x))];
    const [objs, users, jobs] = await Promise.all([
      this.prisma.trackedObject.findMany({ where: { id: { in: objIds } }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
      this.prisma.fieldJob.findMany({ where: { id: { in: jobIds } }, select: { id: true, number: true } }),
    ]);
    const nm = new Map([...objs, ...users].map((x) => [x.id, x.name]));
    const jn = new Map(jobs.map((j) => [j.id, `#${j.number}`]));
    return rows.map((r) => ({
      id: r.id,
      objectId: r.objectId,
      name: nm.get(r.objectId) ?? null,
      day: r.day,
      category: r.category as StaffExpenseCategory,
      amount: rupees(r.amountPaise),
      note: r.note,
      jobId: r.jobId,
      jobNumber: r.jobId ? (jn.get(r.jobId) ?? null) : null,
      hasPhoto: !!r.photoPath,
      status: r.status as StaffExpenseStatus,
      decisionNote: r.decisionNote,
      decidedBy: r.decidedById ? (nm.get(r.decidedById) ?? null) : null,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      flags: expenseFlags(r, near),
      approvedBy: r.approvedById ? (nm.get(r.approvedById) ?? null) : null,
      approvedAt: r.approvedAt?.toISOString() ?? null,
      paidBy: r.paidById ? (nm.get(r.paidById) ?? null) : null,
      paidAt: r.paidAt?.toISOString() ?? null,
      payMethod: (r.payMethod as StaffExpensePayMethod | null) ?? null,
      payRef: r.payRef,
    }));
  }
}
