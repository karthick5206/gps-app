import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Interval, Timeout } from '@nestjs/schedule';
import { Prisma, RecurringInvoice } from '@prisma/client';
import { GeneralInvoiceInput, RECURRING_FREQUENCIES, recurringDate, RecurringFrequency, RecurringInvoiceDto, RecurringInvoiceInput, RecurringStatus, RecurringTemplate } from '@veetracer/shared';
import { AuthContext } from '../access/auth-context';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { GeneralInvoicesService, istDay, normaliseGeneral } from './general-invoices.service';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Invoices of a day are issued from this hour (India time), so they arrive in the morning. */
const ISSUE_FROM_HOUR_IST = 7;
const MAX_PERIODS = 120;

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const istHour = (ms: number) => new Date(ms + 330 * 60_000).getUTCHours();

/** The full invoice request of the k-th period (validated like a hand-made general invoice). */
export function periodInvoice(t: RecurringTemplate, issuedOn: string, dueDays: number, today: string): GeneralInvoiceInput {
  return normaliseGeneral({ ...t, issuedOn, paymentMode: 'DUE', paymentReference: '', paidOn: '', dueOn: addDays(issuedOn, dueDays) }, today);
}

/** Next date after `issued` invoices, or null when it falls after endOn. */
export function nextDate(r: Pick<RecurringInvoice, 'startOn' | 'endOn' | 'frequency'>, issued: number): string | null {
  const next = recurringDate(r.startOn, r.frequency as RecurringFrequency, issued);
  return next <= r.endOn ? next : null;
}

/**
 * Recurring general invoices (Super Admin): a schedule repeats one invoice every month or year. The job below issues each
 * due invoice as "payment due" (dated its schedule day, e-mailed when the template says so), in the same series as every
 * other invoice. One invoice per schedule per run, so a missed run catches up one period at a time.
 */
@Injectable()
export class RecurringInvoicesService {
  private readonly logger = new Logger('RecurringInvoices');
  private running = false;
  private readonly enabled = (process.env.RECURRING_INVOICES ?? 'on').toLowerCase() !== 'off';

  constructor(
    private readonly prisma: PrismaService,
    private readonly general: GeneralInvoicesService,
    private readonly audit: AuditService,
  ) {}

  private check(dto: RecurringInvoiceInput, today: string): RecurringInvoiceInput {
    const name = (dto.name ?? '').trim();
    if (!name || name.length > 120) throw new BadRequestException('Enter a name for the schedule (up to 120 characters)');
    if (!(RECURRING_FREQUENCIES as readonly string[]).includes(dto.frequency)) throw new BadRequestException('Choose monthly or yearly');
    if (!DAY.test(dto.startOn ?? '') || !DAY.test(dto.endOn ?? '')) throw new BadRequestException('Choose the start and end dates');
    if (dto.endOn < dto.startOn) throw new BadRequestException('The end date must be on or after the start date');
    if (recurringDate(dto.startOn, dto.frequency, MAX_PERIODS) <= dto.endOn) throw new BadRequestException(`At most ${MAX_PERIODS} invoices per schedule`);
    const dueDays = Number(dto.dueDays);
    if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 365) throw new BadRequestException('Payment due days: 0 to 365');
    // Validate the template exactly as an invoice of the first period would be.
    const d = periodInvoice(dto.template, dto.startOn <= today ? dto.startOn : today, dueDays, today);
    const template: RecurringTemplate = { companyId: d.companyId, buyer: d.buyer, lines: d.lines, gstRatePct: d.gstRatePct, ratesIncludeGst: d.ratesIncludeGst, notes: d.notes, sendEmail: d.sendEmail };
    return { name, template, frequency: dto.frequency, startOn: dto.startOn, endOn: dto.endOn, dueDays };
  }

  private async dto(r: RecurringInvoice): Promise<RecurringInvoiceDto> {
    const t = r.template as unknown as RecurringTemplate;
    const last = r.lastInvoiceId ? await this.prisma.invoice.findUnique({ where: { id: r.lastInvoiceId }, select: { number: true } }) : null;
    return {
      id: r.id,
      name: r.name,
      template: t,
      frequency: r.frequency as RecurringFrequency,
      startOn: r.startOn,
      endOn: r.endOn,
      dueDays: r.dueDays,
      status: r.status as RecurringStatus,
      nextOn: r.nextOn,
      issuedCount: r.issuedCount,
      lastInvoiceNumber: last?.number ?? null,
      lastError: r.lastError,
      totalPaise: await this.general.totalOf(t),
      createdAt: r.createdAt.toISOString(),
    };
  }

  async list(): Promise<RecurringInvoiceDto[]> {
    const rows = await this.prisma.recurringInvoice.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'desc' }] });
    return Promise.all(rows.map((r) => this.dto(r)));
  }

  async create(ctx: AuthContext, dto: RecurringInvoiceInput): Promise<RecurringInvoiceDto> {
    const v = this.check(dto, istDay(Date.now()));
    if (v.template.companyId && !(await this.prisma.company.findUnique({ where: { id: v.template.companyId }, select: { id: true } }))) throw new NotFoundException('Company not found');
    const row = await this.prisma.recurringInvoice.create({
      data: {
        name: v.name,
        companyId: v.template.companyId,
        template: v.template as unknown as Prisma.InputJsonValue,
        frequency: v.frequency,
        startOn: v.startOn,
        endOn: v.endOn,
        nextOn: v.startOn,
        dueDays: v.dueDays,
        createdById: ctx.userId,
      },
    });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'RecurringInvoice', entityId: row.id, after: { name: v.name, frequency: v.frequency, startOn: v.startOn, endOn: v.endOn } });
    void this.runDue(Date.now()); // a schedule starting today or earlier issues its first invoice now
    return this.dto(row);
  }

  /** Edits the name, template, end date and due days (start and frequency stay: they fix the invoice dates). */
  async update(ctx: AuthContext, id: string, dto: RecurringInvoiceInput): Promise<RecurringInvoiceDto> {
    const r = await this.prisma.recurringInvoice.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Schedule not found');
    const v = this.check({ ...dto, startOn: r.startOn, frequency: r.frequency as RecurringFrequency }, istDay(Date.now()));
    const nextOn = r.status === 'ENDED' ? null : nextDate({ ...r, endOn: v.endOn }, r.issuedCount);
    const row = await this.prisma.recurringInvoice.update({
      where: { id },
      data: { name: v.name, companyId: v.template.companyId, template: v.template as unknown as Prisma.InputJsonValue, endOn: v.endOn, dueDays: v.dueDays, nextOn, status: nextOn || r.status !== 'ACTIVE' ? r.status : 'ENDED' },
    });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'RecurringInvoice', entityId: id, before: { name: r.name, endOn: r.endOn, dueDays: r.dueDays }, after: { name: v.name, endOn: v.endOn, dueDays: v.dueDays } });
    return this.dto(row);
  }

  /** Pause, resume or end a schedule. Resuming catches up missed periods one by one. */
  async setStatus(ctx: AuthContext, id: string, status: RecurringStatus): Promise<RecurringInvoiceDto> {
    const r = await this.prisma.recurringInvoice.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Schedule not found');
    if (r.status === 'ENDED') throw new BadRequestException('This schedule has ended');
    const data = status === 'ENDED' ? { status, nextOn: null } : { status };
    const row = await this.prisma.recurringInvoice.update({ where: { id }, data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'RecurringInvoice', entityId: id, before: { status: r.status }, after: { status } });
    if (status === 'ACTIVE') void this.runDue(Date.now());
    return this.dto(row);
  }

  @Timeout(3 * 60_000)
  initial(): Promise<void> {
    return this.runDue(Date.now());
  }

  @Interval(15 * 60_000)
  tick(): Promise<void> {
    return this.runDue(Date.now());
  }

  /** Issues every due period (one per schedule per run) from ISSUE_FROM_HOUR_IST India time. */
  async runDue(now: number): Promise<void> {
    if (!this.enabled || this.running || istHour(now) < ISSUE_FROM_HOUR_IST) return;
    this.running = true;
    try {
      const today = istDay(now);
      const due = await this.prisma.recurringInvoice.findMany({ where: { status: 'ACTIVE', nextOn: { lte: today } }, select: { id: true } });
      for (const { id } of due) await this.issueNext(id, now);
    } catch (e) {
      this.logger.error(`Recurring invoices run failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** One period of one schedule, in one transaction with the schedule row locked (safe with several API instances). */
  private async issueNext(id: string, now: number): Promise<void> {
    const today = istDay(now);
    try {
      const done = await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "RecurringInvoice" WHERE "id" = ${id}::uuid AND "status" = 'ACTIVE' AND "nextOn" <= ${today} FOR UPDATE SKIP LOCKED`;
        if (!locked.length) return null;
        const r = (await tx.recurringInvoice.findUnique({ where: { id } }))!;
        const d = periodInvoice(r.template as unknown as RecurringTemplate, r.nextOn!, r.dueDays, today);
        const inv = await this.general.createInTx(tx, d, now);
        const issued = r.issuedCount + 1;
        const nextOn = nextDate(r, issued);
        await tx.recurringInvoice.update({ where: { id }, data: { issuedCount: issued, nextOn, status: nextOn ? 'ACTIVE' : 'ENDED', lastInvoiceId: inv.id, lastError: null } });
        return { inv, sendEmail: d.sendEmail, name: r.name };
      });
      if (!done) return;
      this.logger.log(`Issued ${done.inv.number} for schedule "${done.name}"`);
      await this.audit.recordSystem({ companyId: null, userId: null, ip: null }, { action: 'CREATE', entity: 'Invoice', entityId: done.inv.id, after: { number: done.inv.number, kind: 'GENERAL', recurring: id, totalPaise: done.inv.totalPaise } });
      await this.general.afterIssue(done.inv, done.sendEmail);
    } catch (e) {
      const msg = (e as Error).message;
      this.logger.warn(`Recurring invoice ${id} failed: ${msg}`);
      await this.prisma.recurringInvoice.update({ where: { id }, data: { lastError: msg.slice(0, 500) } }).catch(() => undefined);
    }
  }
}
