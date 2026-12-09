import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Invoice, Prisma } from '@prisma/client';
import {
  financialYear,
  formatInvoiceNumber,
  GENERAL_GST_RATES,
  GENERAL_INVOICE_MAX_LINES,
  generalInvoiceTotals,
  GeneralInvoiceInput,
  GeneralProformaInput,
  gstinError,
  InvoiceDto,
  InvoicePaymentInput,
  OFFLINE_PAYMENT_MODES,
  stateByCode,
} from '@veetracer/shared';
import { AuthContext } from '../access/auth-context';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { nextInvoiceSeq } from './invoice-numbering';
import { InvoiceSnapshot, renderInvoicePdf } from './invoice-pdf';
import { bankDetails, invoiceDto, InvoicesService, supplierParty } from './invoices.service';
import { LicenceSettingsService } from './licence-settings.service';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const IST_MS = 330 * 60_000;
/** YYYY-MM-DD of an instant in India time. */
export const istDay = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10);
/** Noon India time of a YYYY-MM-DD (dates without a time are stored at midday, so they never shift a day). */
const istNoon = (day: string) => new Date(`${day}T12:00:00+05:30`);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Checks and tidies a general invoice request; throws a readable 400 on the first problem. */
export function normaliseGeneral(dto: GeneralInvoiceInput, today: string): GeneralInvoiceInput {
  const bad = (m: string): never => {
    throw new BadRequestException(m);
  };
  const b = dto.buyer ?? ({} as GeneralInvoiceInput['buyer']);
  const buyer = {
    name: (b.name ?? '').trim(),
    address: (b.address ?? '').trim(),
    city: (b.city ?? '').trim(),
    stateCode: (b.stateCode ?? '').trim(),
    pin: (b.pin ?? '').trim(),
    gstin: (b.gstin ?? '').trim().toUpperCase(),
    email: (b.email ?? '').trim(),
  };
  if (!buyer.name) bad('Enter the customer name');
  if (!buyer.address) bad('Enter the customer address');
  if (!stateByCode(buyer.stateCode)) bad('Choose the customer state');
  if (buyer.pin && !/^\d{6}$/.test(buyer.pin)) bad('PIN code must be 6 digits');
  if (buyer.gstin) {
    const e = gstinError(buyer.gstin, buyer.stateCode);
    if (e) bad(e);
  }
  if (buyer.email && !EMAIL.test(buyer.email)) bad('Customer e-mail is not valid');
  if (dto.sendEmail && !buyer.email) bad('Enter the customer e-mail to send the invoice');
  if (!Array.isArray(dto.lines) || !dto.lines.length) bad('Add at least one line');
  if (dto.lines.length > GENERAL_INVOICE_MAX_LINES) bad(`At most ${GENERAL_INVOICE_MAX_LINES} lines`);
  const lines = dto.lines.map((l, i) => {
    const n = i + 1;
    const description = (l.description ?? '').trim();
    const hsnSac = (l.hsnSac ?? '').trim();
    const unit = (l.unit ?? '').trim();
    if (!description) bad(`Line ${n}: enter a description`);
    if (description.length > 300) bad(`Line ${n}: description is too long`);
    if (hsnSac && !/^\d{4,8}$/.test(hsnSac)) bad(`Line ${n}: HSN / SAC must be 4 to 8 digits`);
    if (unit.length > 12) bad(`Line ${n}: unit is too long`);
    const quantity = Number(l.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000 || Math.round(quantity * 1000) !== quantity * 1000) bad(`Line ${n}: quantity must be more than 0 (up to 3 decimals)`);
    const ratePaise = Number(l.ratePaise);
    if (!Number.isInteger(ratePaise) || ratePaise < 0 || ratePaise > 100_000_000_00) bad(`Line ${n}: enter a valid rate`);
    return { description, hsnSac, unit, quantity, ratePaise };
  });
  if (!(GENERAL_GST_RATES as readonly number[]).includes(dto.gstRatePct)) bad('Choose a GST rate');
  if (!DAY.test(dto.issuedOn ?? '')) bad('Choose the invoice date');
  if (dto.issuedOn > today) bad('The invoice date can not be in the future');
  // Only the current financial year: earlier years are closed (GST returns filed).
  const fyStart = Number(today.slice(5, 7)) >= 4 ? `${today.slice(0, 4)}-04-01` : `${Number(today.slice(0, 4)) - 1}-04-01`;
  if (dto.issuedOn < fyStart) bad(`The invoice date must be in the current financial year (from ${fyStart})`);
  const due = dto.paymentMode === 'DUE';
  if (!due && !(OFFLINE_PAYMENT_MODES as readonly string[]).includes(dto.paymentMode)) bad('Choose how it was paid, or Payment due');
  if (due && (!DAY.test(dto.dueOn ?? '') || dto.dueOn < dto.issuedOn)) bad('Choose a due date on or after the invoice date');
  if (!due && (!DAY.test(dto.paidOn ?? '') || dto.paidOn > today)) bad('Choose the payment date (not in the future)');
  const notes = (dto.notes ?? '').trim();
  if (notes.length > 1000) bad('Notes are too long');
  return {
    companyId: dto.companyId || null,
    buyer,
    lines,
    gstRatePct: dto.gstRatePct,
    ratesIncludeGst: !!dto.ratesIncludeGst,
    issuedOn: dto.issuedOn,
    paymentMode: dto.paymentMode,
    paymentReference: due ? '' : (dto.paymentReference ?? '').trim().slice(0, 120),
    paidOn: due ? '' : dto.paidOn,
    dueOn: due ? dto.dueOn : '',
    notes,
    sendEmail: !!dto.sendEmail,
  };
}

/**
 * General (free-form) GST tax invoices made by a Super Admin: devices, installation, other solutions. They take the next
 * number of the licence invoice series (same counter, gap-free), print with the same layout and logo, and appear in the
 * same invoice list and GST summary. Paid at issue, or "payment due" with the payment recorded later.
 */
@Injectable()
export class GeneralInvoicesService {
  private readonly logger = new Logger('GeneralInvoices');

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LicenceSettingsService,
    private readonly invoices: InvoicesService,
    private readonly audit: AuditService,
  ) {}

  private async snapshot(d: GeneralInvoiceInput, meta: { number: string; issuedAt: Date; draft?: boolean }): Promise<InvoiceSnapshot> {
    const s = await this.settings.get();
    const t = generalInvoiceTotals(d.lines, d.gstRatePct, d.ratesIncludeGst, s.stateCode, d.buyer.stateCode);
    if (t.totalPaise <= 0) throw new BadRequestException('The invoice total must be more than ₹0');
    const ut = t.kind === 'CGST_UTGST';
    const due = d.paymentMode === 'DUE';
    return {
      number: meta.number,
      issuedAt: meta.issuedAt.toISOString(),
      supplier: supplierParty(s),
      buyer: {
        name: d.buyer.name,
        addressLines: d.buyer.address.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
        city: d.buyer.city,
        stateCode: d.buyer.stateCode,
        pin: d.buyer.pin,
        gstin: d.buyer.gstin || null,
        email: d.buyer.email,
      },
      sacCode: d.lines.find((l) => l.hsnSac)?.hsnSac ?? '',
      lines: d.lines.map((l, i) => ({
        description: l.description,
        hsnSac: l.hsnSac,
        unit: l.unit,
        quantity: l.quantity,
        unitPaise: l.ratePaise,
        amountPaise: t.lines[i].enteredPaise,
        taxablePaise: t.lines[i].taxablePaise,
      })),
      taxKind: t.kind,
      gstRatePct: d.gstRatePct,
      taxablePaise: t.taxablePaise,
      cgstPaise: t.cgstPaise,
      sgstPaise: ut ? 0 : t.sgstPaise,
      utgstPaise: ut ? t.sgstPaise : 0,
      igstPaise: t.igstPaise,
      totalPaise: t.totalPaise,
      paymentMode: d.paymentMode,
      paymentReference: d.paymentReference || null,
      paidAt: due ? null : istNoon(d.paidOn).toISOString(),
      dueAt: due ? istNoon(d.dueOn).toISOString() : null,
      general: { ratesIncludeGst: d.ratesIncludeGst },
      notes: d.notes,
      ...(meta.draft ? { draft: true } : {}),
      bank: bankDetails(s),
      terms: s.terms,
      footerNote: s.footerNote,
    };
  }

  /** The PDF as it will look, marked DRAFT, without a number; nothing is stored. */
  async preview(dto: GeneralInvoiceInput): Promise<Buffer> {
    const d = normaliseGeneral(dto, istDay(Date.now()));
    const snap = await this.snapshot(d, { number: 'DRAFT (number given when issued)', issuedAt: istNoon(d.issuedOn), draft: true });
    return renderInvoicePdf(snap, await this.settings.logo());
  }

  async issue(ctx: AuthContext, dto: GeneralInvoiceInput): Promise<InvoiceDto> {
    const now = Date.now();
    const d = normaliseGeneral(dto, istDay(now));
    if (d.companyId && !(await this.prisma.company.findUnique({ where: { id: d.companyId }, select: { id: true } }))) throw new NotFoundException('Company not found');
    const inv = await this.prisma.$transaction(async (tx) => {
      const row = await this.createInTx(tx, d, now);
      await this.audit.record(ctx, { action: 'CREATE', entity: 'Invoice', entityId: row.id, after: { number: row.number, kind: 'GENERAL', buyer: row.buyerName, totalPaise: row.totalPaise, payment: d.paymentMode } }, tx);
      return row;
    });
    await this.afterIssue(inv, d.sendEmail);
    return invoiceDto((await this.prisma.invoice.findUnique({ where: { id: inv.id } }))!);
  }

  /**
   * Inserts the invoice with the next number of the series. Must run in the caller's transaction: the counter row lock is
   * held until commit, so numbers stay gap-free and dates stay in number order (an invoice may not be dated before the
   * last one). `d` must be normalised.
   */
  async createInTx(tx: Prisma.TransactionClient, d: GeneralInvoiceInput, now: number): Promise<Invoice> {
    const s = await this.settings.get();
    // Today: the moment of issue (keeps the list in order); an earlier date: midday India time of that day.
    const issuedAt = d.issuedOn === istDay(now) ? new Date(now) : istNoon(d.issuedOn);
    const fy = financialYear(issuedAt);
    const seq = await nextInvoiceSeq(tx, fy);
    const last = await tx.invoice.findFirst({ where: { fy, seq: { lt: seq } }, orderBy: { seq: 'desc' }, select: { number: true, issuedAt: true } });
    if (last && istDay(last.issuedAt.getTime()) > d.issuedOn) {
      throw new BadRequestException(`The invoice date can not be before ${istDay(last.issuedAt.getTime())}, the date of the last invoice ${last.number}`);
    }
    const number = formatInvoiceNumber(s.invoicePrefix, fy, seq);
    const snap = await this.snapshot(d, { number, issuedAt });
    return tx.invoice.create({
      data: {
        number,
        fy,
        seq,
        kind: 'GENERAL',
        issuedAt,
        orderId: null,
        companyId: d.companyId,
        buyerName: snap.buyer.name,
        buyerGstin: snap.buyer.gstin,
        buyerStateCode: snap.buyer.stateCode,
        supplier: snap.supplier as unknown as Prisma.InputJsonValue,
        buyer: snap.buyer as unknown as Prisma.InputJsonValue,
        lines: snap as unknown as Prisma.InputJsonValue,
        taxKind: snap.taxKind,
        gstRatePct: snap.gstRatePct,
        sacCode: snap.sacCode,
        taxablePaise: snap.taxablePaise,
        cgstPaise: snap.cgstPaise,
        sgstPaise: snap.sgstPaise,
        utgstPaise: snap.utgstPaise,
        igstPaise: snap.igstPaise,
        totalPaise: snap.totalPaise,
        paymentMode: d.paymentMode,
        paymentReference: snap.paymentReference,
        paidAt: snap.paidAt ? new Date(snap.paidAt) : null,
        dueAt: snap.dueAt ? new Date(snap.dueAt) : null,
      },
    });
  }

  /** After commit: e-mail (renders and stores the PDF) or just store the PDF. Failures only log; Resend is available. */
  async afterIssue(inv: Invoice, sendEmail: boolean): Promise<void> {
    if (sendEmail) await this.invoices.deliver(inv.id).catch((e: Error) => this.logger.warn(`Invoice ${inv.number} e-mail failed: ${e.message}`));
    else await this.invoices.pdf(inv).catch((e: Error) => this.logger.warn(`Invoice ${inv.number} PDF failed: ${e.message}`));
  }

  /** The request that would re-create this general invoice (fills the edit form). */
  async input(id: string): Promise<GeneralInvoiceInput & { number: string; status: string }> {
    const inv = await this.prisma.invoice.findUnique({ where: { id } });
    if (!inv || inv.kind !== 'GENERAL') throw new NotFoundException('General invoice not found');
    const s = inv.lines as unknown as InvoiceSnapshot;
    const due = inv.paymentMode === 'DUE';
    return {
      number: inv.number,
      status: inv.status,
      companyId: inv.companyId,
      buyer: { name: s.buyer.name, address: s.buyer.addressLines.join('\n'), city: s.buyer.city ?? '', stateCode: s.buyer.stateCode, pin: s.buyer.pin ?? '', gstin: s.buyer.gstin ?? '', email: s.buyer.email ?? '' },
      lines: s.lines.map((l) => ({ description: l.description ?? '', hsnSac: l.hsnSac ?? '', quantity: l.quantity, unit: l.unit ?? '', ratePaise: l.unitPaise })),
      gstRatePct: s.gstRatePct as GeneralInvoiceInput['gstRatePct'],
      ratesIncludeGst: !!s.general?.ratesIncludeGst,
      issuedOn: istDay(inv.issuedAt.getTime()),
      paymentMode: inv.paymentMode as GeneralInvoiceInput['paymentMode'],
      paymentReference: inv.paymentReference ?? '',
      paidOn: !due && inv.paidAt ? istDay(inv.paidAt.getTime()) : '',
      dueOn: due && inv.dueAt ? istDay(inv.dueAt.getTime()) : '',
      notes: s.notes ?? '',
      sendEmail: false,
    };
  }

  /**
   * Corrects a general invoice: keeps its number; the date may move only between its neighbours in the series and within
   * its financial year. The PDF is re-rendered (and e-mailed again when sendEmail is ticked); the old values go to the
   * audit log.
   */
  async edit(ctx: AuthContext, id: string, dto: GeneralInvoiceInput): Promise<InvoiceDto> {
    const now = Date.now();
    const d = normaliseGeneral(dto, istDay(now));
    if (d.companyId && !(await this.prisma.company.findUnique({ where: { id: d.companyId }, select: { id: true } }))) throw new NotFoundException('Company not found');
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id } });
      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.kind !== 'GENERAL') throw new BadRequestException('Only general invoices can be edited; licence invoices are corrected with a credit note');
      if (inv.status === 'CANCELLED') throw new BadRequestException('A cancelled invoice can not be edited');
      const sameDay = istDay(inv.issuedAt.getTime()) === d.issuedOn;
      const issuedAt = sameDay ? inv.issuedAt : istNoon(d.issuedOn);
      if (financialYear(issuedAt) !== inv.fy) throw new BadRequestException(`The date must stay in the financial year ${inv.fy}`);
      const [prev, next] = await Promise.all([
        tx.invoice.findFirst({ where: { fy: inv.fy, seq: { lt: inv.seq } }, orderBy: { seq: 'desc' }, select: { number: true, issuedAt: true } }),
        tx.invoice.findFirst({ where: { fy: inv.fy, seq: { gt: inv.seq } }, orderBy: { seq: 'asc' }, select: { number: true, issuedAt: true } }),
      ]);
      if (prev && istDay(prev.issuedAt.getTime()) > d.issuedOn) throw new BadRequestException(`The date can not be before ${istDay(prev.issuedAt.getTime())} (invoice ${prev.number})`);
      if (next && istDay(next.issuedAt.getTime()) < d.issuedOn) throw new BadRequestException(`The date can not be after ${istDay(next.issuedAt.getTime())} (invoice ${next.number})`);
      const snap = await this.snapshot(d, { number: inv.number, issuedAt });
      const updated = await tx.invoice.update({
        where: { id },
        data: {
          issuedAt,
          companyId: d.companyId,
          buyerName: snap.buyer.name,
          buyerGstin: snap.buyer.gstin,
          buyerStateCode: snap.buyer.stateCode,
          supplier: snap.supplier as unknown as Prisma.InputJsonValue,
          buyer: snap.buyer as unknown as Prisma.InputJsonValue,
          lines: snap as unknown as Prisma.InputJsonValue,
          taxKind: snap.taxKind,
          gstRatePct: snap.gstRatePct,
          sacCode: snap.sacCode,
          taxablePaise: snap.taxablePaise,
          cgstPaise: snap.cgstPaise,
          sgstPaise: snap.sgstPaise,
          utgstPaise: snap.utgstPaise,
          igstPaise: snap.igstPaise,
          totalPaise: snap.totalPaise,
          paymentMode: d.paymentMode,
          paymentReference: snap.paymentReference,
          paidAt: snap.paidAt ? new Date(snap.paidAt) : null,
          dueAt: snap.dueAt ? new Date(snap.dueAt) : null,
          pdfFile: null,
          editedAt: new Date(now),
        },
      });
      const brief = (i: { buyerName: string; totalPaise: number; paymentMode: string; issuedAt: Date }) => ({ buyer: i.buyerName, totalPaise: i.totalPaise, payment: i.paymentMode, date: istDay(i.issuedAt.getTime()) });
      await this.audit.record(ctx, { action: 'UPDATE', entity: 'Invoice', entityId: id, before: { ...brief(inv), lines: JSON.stringify((inv.lines as unknown as InvoiceSnapshot).lines) }, after: { ...brief(updated), lines: JSON.stringify(snap.lines) } }, tx);
      return updated;
    });
    await this.afterIssue(row, d.sendEmail);
    return invoiceDto((await this.prisma.invoice.findUnique({ where: { id } }))!);
  }

  /** Cancels a general invoice: the number stays used (no gap), the PDF shows CANCELLED, the GST summary counts zero. */
  async cancel(ctx: AuthContext, id: string, reason: string): Promise<InvoiceDto> {
    const why = (reason ?? '').trim();
    if (why.length < 3) throw new BadRequestException('Give a reason for cancelling');
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id } });
      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.kind !== 'GENERAL') throw new BadRequestException('Only general invoices can be cancelled; licence invoices are corrected with a credit note');
      if (inv.status === 'CANCELLED') throw new BadRequestException('This invoice is already cancelled');
      const at = new Date();
      const snap = { ...(inv.lines as unknown as InvoiceSnapshot), cancelled: { at: at.toISOString(), reason: why } };
      const updated = await tx.invoice.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: at, cancelReason: why, lines: snap as unknown as Prisma.InputJsonValue, pdfFile: null } });
      await this.audit.record(ctx, { action: 'UPDATE', entity: 'Invoice', entityId: id, before: { status: 'ISSUED' }, after: { status: 'CANCELLED', reason: why } }, tx);
      return updated;
    });
    await this.invoices.pdf(row).catch((e: Error) => this.logger.warn(`Invoice ${row.number} PDF failed: ${e.message}`));
    return invoiceDto(row);
  }

  /** Total of one invoice of these lines (for lists). */
  async totalOf(d: Pick<GeneralInvoiceInput, 'lines' | 'gstRatePct' | 'ratesIncludeGst' | 'buyer'>): Promise<number> {
    const s = await this.settings.get();
    return generalInvoiceTotals(d.lines, d.gstRatePct, d.ratesIncludeGst, s.stateCode, d.buyer.stateCode).totalPaise;
  }

  /** Records the payment of a "payment due" general invoice; the PDF is re-rendered as PAID. */
  async recordPayment(ctx: AuthContext, id: string, dto: InvoicePaymentInput): Promise<InvoiceDto> {
    const today = istDay(Date.now());
    if (!(OFFLINE_PAYMENT_MODES as readonly string[]).includes(dto.paymentMode)) throw new BadRequestException('Choose how it was paid');
    if (!DAY.test(dto.paidOn ?? '') || dto.paidOn > today) throw new BadRequestException('Choose the payment date (not in the future)');
    const reference = (dto.paymentReference ?? '').trim().slice(0, 120) || null;
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id } });
      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.status === 'CANCELLED') throw new BadRequestException('This invoice is cancelled');
      if (inv.kind !== 'GENERAL' || inv.paymentMode !== 'DUE') throw new BadRequestException('This invoice is already paid');
      if (dto.paidOn < istDay(inv.issuedAt.getTime())) throw new BadRequestException('The payment date can not be before the invoice date');
      const paidAt = istNoon(dto.paidOn);
      const snap = { ...(inv.lines as unknown as InvoiceSnapshot), paymentMode: dto.paymentMode, paymentReference: reference, paidAt: paidAt.toISOString() };
      const row = await tx.invoice.update({
        where: { id },
        data: { paymentMode: dto.paymentMode, paymentReference: reference, paidAt, lines: snap as unknown as Prisma.InputJsonValue, pdfFile: null },
      });
      await this.audit.record(ctx, { action: 'UPDATE', entity: 'Invoice', entityId: id, before: { payment: 'DUE' }, after: { payment: dto.paymentMode, reference, paidOn: dto.paidOn } }, tx);
      return row;
    });
    await this.invoices.pdf(updated).catch((e: Error) => this.logger.warn(`Invoice ${updated.number} PDF failed: ${e.message}`));
    return invoiceDto(updated);
  }

  // ───────────── General pro-formas (any items; not tax invoices) ─────────────

  /** Checks a pro-forma request with the general-invoice rules (as if issued today, payment due). */
  private normaliseProforma(dto: GeneralProformaInput, today: string): { d: GeneralInvoiceInput; validDays: number } {
    const validDays = Math.round(Number(dto.validDays));
    if (!Number.isFinite(validDays) || validDays < 1 || validDays > 365) throw new BadRequestException('Valid for must be 1 to 365 days');
    const d = normaliseGeneral({ ...dto, issuedOn: today, paymentMode: 'DUE', paymentReference: '', paidOn: '', dueOn: today, sendEmail: false }, today);
    return { d, validDays };
  }

  /** The printed pro-forma: the general-invoice layout, marked pro-forma (valid until; no payment line). */
  private async proformaSnapshot(d: GeneralInvoiceInput, meta: { number: string; issuedAt: Date; validUntil: Date; draft?: boolean }): Promise<InvoiceSnapshot> {
    const snap = await this.snapshot(d, { number: meta.number, issuedAt: meta.issuedAt, draft: meta.draft });
    return { ...snap, proforma: { validUntil: meta.validUntil.toISOString() }, paymentMode: 'BANK_TRANSFER', paymentReference: null, paidAt: meta.issuedAt.toISOString(), dueAt: null };
  }

  /** The pro-forma PDF as it will look (DRAFT number), nothing stored. */
  async proformaPreview(dto: GeneralProformaInput): Promise<Buffer> {
    const now = Date.now();
    const { d, validDays } = this.normaliseProforma(dto, istDay(now));
    const snap = await this.proformaSnapshot(d, { number: 'DRAFT (number given when saved)', issuedAt: new Date(now), validUntil: new Date(now + validDays * 86_400_000), draft: true });
    return renderInvoicePdf(snap, await this.settings.logo());
  }

  /** New general pro-forma: next number of the <prefix>/PI/<FY>/<seq> series shared with licence pro-formas. Never e-mailed here. */
  async createProforma(ctx: AuthContext, dto: GeneralProformaInput): Promise<{ id: string; number: string }> {
    const now = Date.now();
    const { d, validDays } = this.normaliseProforma(dto, istDay(now));
    if (d.companyId && !(await this.prisma.company.findUnique({ where: { id: d.companyId }, select: { id: true } }))) throw new NotFoundException('Company not found');
    const s = await this.settings.get();
    const issuedAt = new Date(now);
    const validUntil = new Date(now + validDays * 86_400_000);
    const fy = financialYear(issuedAt);
    for (let attempt = 0; attempt < 3; attempt++) {
      const last = await this.prisma.licenceProforma.aggregate({ where: { fy }, _max: { seq: true } });
      const seq = (last._max.seq ?? 0) + 1;
      const number = `${s.invoicePrefix}/PI/${fy}/${String(seq).padStart(4, '0')}`;
      const snap = await this.proformaSnapshot(d, { number, issuedAt, validUntil });
      try {
        const row = await this.prisma.licenceProforma.create({
          data: {
            number,
            fy,
            seq,
            companyId: d.companyId,
            buyerName: snap.buyer.name,
            issuedAt,
            validUntil,
            totalPaise: snap.totalPaise,
            discountPaise: 0,
            request: { items: [], renewSeatIds: [], discountPaise: 0, general: true } as Prisma.InputJsonValue,
            snapshot: snap as unknown as Prisma.InputJsonValue,
            createdById: ctx.userId,
          },
        });
        await this.audit.record(ctx, { action: 'CREATE', entity: 'licence_proforma', entityId: row.id, details: { number, general: true, buyer: snap.buyer.name, totalPaise: snap.totalPaise } });
        return { id: row.id, number };
      } catch (e) {
        // Two pro-formas at the same moment took the same number: take the next one.
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
    throw new BadRequestException('Could not number the pro-forma; try again');
  }

  private async generalProforma(id: string) {
    const row = await this.prisma.licenceProforma.findUnique({ where: { id } });
    if (!row || !(row.request as { general?: boolean } | null)?.general) throw new NotFoundException('General pro-forma not found');
    return row;
  }

  /** The values of a general pro-forma, to fill the edit / convert form. */
  async proformaInput(id: string): Promise<GeneralProformaInput & { number: string; status: string }> {
    const row = await this.generalProforma(id);
    const s = row.snapshot as unknown as InvoiceSnapshot;
    return {
      number: row.number,
      status: row.status,
      companyId: row.companyId,
      buyer: { name: s.buyer.name, address: s.buyer.addressLines.join('\n'), city: s.buyer.city ?? '', stateCode: s.buyer.stateCode, pin: s.buyer.pin ?? '', gstin: s.buyer.gstin ?? '', email: s.buyer.email ?? '' },
      lines: s.lines.map((l) => ({ description: l.description ?? '', hsnSac: l.hsnSac ?? '', quantity: l.quantity, unit: l.unit ?? '', ratePaise: l.unitPaise })),
      gstRatePct: s.gstRatePct as GeneralInvoiceInput['gstRatePct'],
      ratesIncludeGst: !!s.general?.ratesIncludeGst,
      notes: s.notes ?? '',
      validDays: Math.max(1, Math.round((row.validUntil.getTime() - row.issuedAt.getTime()) / 86_400_000)),
    };
  }

  /** Corrects an open general pro-forma: same number and date; validity counted from its date. Old values audited. */
  async editProforma(ctx: AuthContext, id: string, dto: GeneralProformaInput): Promise<{ id: string; number: string }> {
    const row = await this.generalProforma(id);
    if (row.status !== 'OPEN') throw new BadRequestException(row.status === 'PAID' ? 'This pro-forma is already paid' : 'This pro-forma is cancelled');
    const { d, validDays } = this.normaliseProforma(dto, istDay(Date.now()));
    if (d.companyId && !(await this.prisma.company.findUnique({ where: { id: d.companyId }, select: { id: true } }))) throw new NotFoundException('Company not found');
    const validUntil = new Date(row.issuedAt.getTime() + validDays * 86_400_000);
    const snap = await this.proformaSnapshot(d, { number: row.number, issuedAt: row.issuedAt, validUntil });
    const before = await this.proformaInput(id);
    await this.prisma.licenceProforma.update({
      where: { id },
      data: { companyId: d.companyId, buyerName: snap.buyer.name, validUntil, totalPaise: snap.totalPaise, snapshot: snap as unknown as Prisma.InputJsonValue },
    });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'licence_proforma', entityId: id, before: before as unknown as Record<string, unknown>, after: { ...d, validDays } as unknown as Record<string, unknown> });
    return { id, number: row.number };
  }

  /**
   * Payment received for a general pro-forma: issues the general tax invoice (the values may be corrected on the way) and
   * marks the pro-forma Paid, linked to it.
   */
  async convertProforma(ctx: AuthContext, id: string, dto: GeneralInvoiceInput): Promise<InvoiceDto> {
    const row = await this.generalProforma(id);
    if (row.status !== 'OPEN') throw new BadRequestException(row.status === 'PAID' ? 'This pro-forma is already paid' : 'This pro-forma is cancelled');
    if (dto.paymentMode === 'DUE') throw new BadRequestException('Choose how it was paid');
    const inv = await this.issue(ctx, dto);
    await this.prisma.licenceProforma.update({ where: { id }, data: { status: 'PAID', invoiceId: inv.id } });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'licence_proforma', entityId: id, details: { number: row.number, status: 'PAID', invoice: inv.number } });
    return inv;
  }
}
