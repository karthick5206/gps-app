import { BadRequestException, Injectable, NotFoundException, StreamableFile } from '@nestjs/common';
import { BusinessExpense } from '@prisma/client';
import {
  BusinessExpenseDto,
  BusinessExpenseInput,
  businessExpenseTotals,
  EXPENSE_BILL_MAX_BYTES,
  EXPENSE_CATEGORIES,
  EXPENSE_PAYMENT_MODES,
  GENERAL_GST_RATES,
  gstinError,
  stateByCode,
} from '@veetracer/shared';
import { randomUUID } from 'node:crypto';
import { zipSync } from 'fflate';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AuthContext } from '../access/auth-context';
import { AuditService } from '../audit/audit.service';
import { APP_ROOT } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { CreditNotesService } from './credit-notes.service';
import { istDay } from './general-invoices.service';
import { InvoicesService } from './invoices.service';
import { LicenceSettingsService } from './licence-settings.service';

export const EXPENSE_BILLS_DIR = join(APP_ROOT, 'var', 'expense-bills');
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ENTITY = 'business_expense';

const BILL_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;
type BillType = (typeof BILL_TYPES)[number];
/** Magic bytes per allowed type, so a renamed executable can't be stored as a "PDF". */
const SIGNATURES: Record<BillType, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'image/heic': (b) => b.subarray(4, 8).toString('latin1') === 'ftyp',
};
const EXT: Record<BillType, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' };
const safeName = (name: string) => name.replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120) || 'bill';

export interface UploadedBill {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
}

export interface ExpenseQuery {
  from?: string;
  to?: string;
  category?: string;
}

/** Checks and tidies an expense; throws a readable 400 on the first problem. */
export function normaliseExpense(dto: BusinessExpenseInput, today: string): BusinessExpenseInput {
  const bad = (m: string): never => {
    throw new BadRequestException(m);
  };
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const d: BusinessExpenseInput = {
    spentOn: str(dto.spentOn),
    category: dto.category,
    description: str(dto.description),
    vendorName: str(dto.vendorName),
    vendorGstin: str(dto.vendorGstin).toUpperCase(),
    vendorStateCode: str(dto.vendorStateCode),
    billNumber: str(dto.billNumber),
    amountPaise: Number(dto.amountPaise),
    gstRatePct: Number(dto.gstRatePct) as BusinessExpenseInput['gstRatePct'],
    amountIncludesGst: !!dto.amountIncludesGst,
    paymentMode: dto.paymentMode,
    paymentReference: str(dto.paymentReference).slice(0, 120),
    notes: str(dto.notes),
  };
  if (!DAY.test(d.spentOn)) bad('Choose the expense date');
  if (d.spentOn > today) bad('The expense date can not be in the future');
  if (!(EXPENSE_CATEGORIES as readonly string[]).includes(d.category)) bad('Choose a category');
  if (!d.description) bad('Enter what the expense was for');
  if (d.description.length > 300) bad('The description is too long');
  if (!d.vendorName) bad('Enter the vendor (paid to)');
  if (d.vendorName.length > 200) bad('The vendor name is too long');
  if (!stateByCode(d.vendorStateCode)) bad('Choose the vendor state');
  if (d.vendorGstin) {
    const e = gstinError(d.vendorGstin, d.vendorStateCode);
    if (e) bad(e);
  }
  if (d.billNumber.length > 60) bad('The bill number is too long');
  if (!Number.isInteger(d.amountPaise) || d.amountPaise <= 0 || d.amountPaise > 100_000_000_00) bad('Enter the amount');
  if (!(GENERAL_GST_RATES as readonly number[]).includes(d.gstRatePct)) bad('Choose the GST rate (0 when the bill has no GST)');
  if (!(EXPENSE_PAYMENT_MODES as readonly string[]).includes(d.paymentMode)) bad('Choose how it was paid');
  if (d.notes.length > 1000) bad('Notes are too long');
  return d;
}

export function expenseDto(e: BusinessExpense): BusinessExpenseDto {
  return {
    id: e.id,
    spentOn: e.spentOn,
    category: e.category as BusinessExpenseDto['category'],
    description: e.description,
    vendorName: e.vendorName,
    vendorGstin: e.vendorGstin ?? '',
    vendorStateCode: e.vendorStateCode,
    billNumber: e.billNumber ?? '',
    amountPaise: e.amountPaise,
    gstRatePct: e.gstRatePct as BusinessExpenseDto['gstRatePct'],
    amountIncludesGst: e.amountIncludesGst,
    paymentMode: e.paymentMode as BusinessExpenseDto['paymentMode'],
    paymentReference: e.paymentReference ?? '',
    notes: e.notes ?? '',
    taxablePaise: e.taxablePaise,
    cgstPaise: e.cgstPaise,
    sgstPaise: e.sgstPaise,
    igstPaise: e.igstPaise,
    totalPaise: e.totalPaise,
    bill: e.billFile && e.billName ? { name: e.billName, type: e.billType ?? 'application/octet-stream', size: e.billSize ?? 0 } : null,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

/** Super Admin: the platform owner's business expenses with their bills (input side of the auditor pack). */
@Injectable()
export class BusinessExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LicenceSettingsService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
    private readonly creditNotes: CreditNotesService,
  ) {}

  async list(q: ExpenseQuery): Promise<BusinessExpenseDto[]> {
    const rows = await this.prisma.businessExpense.findMany({
      where: {
        deletedAt: null,
        ...(q.from || q.to ? { spentOn: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
        ...(q.category ? { category: q.category } : {}),
      },
      orderBy: [{ spentOn: 'desc' }, { createdAt: 'desc' }],
      take: 5000,
    });
    return rows.map(expenseDto);
  }

  private async find(id: string): Promise<BusinessExpense> {
    const row = await this.prisma.businessExpense.findUnique({ where: { id } });
    if (!row || row.deletedAt) throw new NotFoundException('Expense not found');
    return row;
  }

  private async amounts(d: BusinessExpenseInput) {
    const s = await this.settings.get();
    return businessExpenseTotals(d, s.stateCode);
  }

  private data(d: BusinessExpenseInput, t: Awaited<ReturnType<BusinessExpensesService['amounts']>>) {
    return {
      spentOn: d.spentOn,
      category: d.category,
      description: d.description,
      vendorName: d.vendorName,
      vendorGstin: d.vendorGstin || null,
      vendorStateCode: d.vendorStateCode,
      billNumber: d.billNumber || null,
      amountPaise: d.amountPaise,
      gstRatePct: d.gstRatePct,
      amountIncludesGst: d.amountIncludesGst,
      ...t,
      paymentMode: d.paymentMode,
      paymentReference: d.paymentReference || null,
      notes: d.notes || null,
    };
  }

  async create(ctx: AuthContext, dto: BusinessExpenseInput): Promise<BusinessExpenseDto> {
    const d = normaliseExpense(dto, istDay(Date.now()));
    const row = await this.prisma.businessExpense.create({ data: { ...this.data(d, await this.amounts(d)), createdById: ctx.userId } });
    await this.audit.record(ctx, { action: 'CREATE', entity: ENTITY, entityId: row.id, after: { ...d } as unknown as Record<string, unknown> });
    return expenseDto(row);
  }

  async update(ctx: AuthContext, id: string, dto: BusinessExpenseInput): Promise<BusinessExpenseDto> {
    const before = await this.find(id);
    const d = normaliseExpense(dto, istDay(Date.now()));
    const row = await this.prisma.businessExpense.update({ where: { id }, data: this.data(d, await this.amounts(d)) });
    await this.audit.record(ctx, { action: 'UPDATE', entity: ENTITY, entityId: id, before: expenseDto(before) as unknown as Record<string, unknown>, after: { ...d } as unknown as Record<string, unknown> });
    return expenseDto(row);
  }

  /** Soft delete: the row and its bill stay (audit), but leave the lists and reports. */
  async remove(ctx: AuthContext, id: string): Promise<void> {
    const before = await this.find(id);
    await this.prisma.businessExpense.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(ctx, { action: 'DELETE', entity: ENTITY, entityId: id, before: expenseDto(before) as unknown as Record<string, unknown> });
  }

  /** Attach (or replace) the vendor bill: PDF or image, at most 10 MB. */
  async attach(ctx: AuthContext, id: string, file: UploadedBill | undefined): Promise<BusinessExpenseDto> {
    const before = await this.find(id);
    if (!file?.buffer?.length) throw new BadRequestException('Choose a file to upload');
    if (file.buffer.length > EXPENSE_BILL_MAX_BYTES) throw new BadRequestException('The file is larger than 10 MB');
    const type = (file.mimetype ?? '').toLowerCase() as BillType;
    if (!BILL_TYPES.includes(type)) throw new BadRequestException('Upload a PDF or an image (JPEG, PNG, WebP, HEIC)');
    if (!SIGNATURES[type](file.buffer)) throw new BadRequestException('The file content does not match its type');
    const month = before.spentOn.slice(0, 7);
    await mkdir(join(EXPENSE_BILLS_DIR, month), { recursive: true });
    const rel = `${month}/${id}-${randomUUID()}.${EXT[type]}`;
    await writeFile(join(EXPENSE_BILLS_DIR, rel), file.buffer);
    const billName = safeName(file.originalname?.trim() || `bill.${EXT[type]}`);
    const row = await this.prisma.businessExpense.update({ where: { id }, data: { billFile: rel, billName, billType: type, billSize: file.buffer.length } });
    if (before.billFile && before.billFile !== rel) await unlink(join(EXPENSE_BILLS_DIR, before.billFile)).catch(() => undefined);
    await this.audit.record(ctx, { action: 'UPDATE', entity: ENTITY, entityId: id, before: { bill: before.billName }, after: { bill: billName } });
    return expenseDto(row);
  }

  async detach(ctx: AuthContext, id: string): Promise<BusinessExpenseDto> {
    const before = await this.find(id);
    if (!before.billFile) return expenseDto(before);
    const row = await this.prisma.businessExpense.update({ where: { id }, data: { billFile: null, billName: null, billType: null, billSize: null } });
    await unlink(join(EXPENSE_BILLS_DIR, before.billFile)).catch(() => undefined);
    await this.audit.record(ctx, { action: 'UPDATE', entity: ENTITY, entityId: id, before: { bill: before.billName }, after: { bill: null } });
    return expenseDto(row);
  }

  /**
   * Auditor pack, documents part: every sales invoice and credit note PDF and every expense bill of the period (India
   * dates, inclusive) in one ZIP (stored, not compressed: PDFs and photos are compressed already).
   */
  async documentsZip(from: string, to: string): Promise<{ file: Buffer; name: string }> {
    if (!DAY.test(from) || !DAY.test(to) || from > to) throw new BadRequestException('Choose the period (from / to)');
    const issuedAt = { gte: new Date(`${from}T00:00:00+05:30`), lte: new Date(`${to}T23:59:59.999+05:30`) };
    const [invoices, credits, expenses] = await Promise.all([
      this.prisma.invoice.findMany({ where: { issuedAt }, orderBy: [{ fy: 'asc' }, { seq: 'asc' }] }),
      this.prisma.creditNote.findMany({ where: { issuedAt }, orderBy: [{ fy: 'asc' }, { seq: 'asc' }] }),
      this.prisma.businessExpense.findMany({ where: { deletedAt: null, spentOn: { gte: from, lte: to }, billFile: { not: null } }, orderBy: { spentOn: 'asc' } }),
    ]);
    if (invoices.length + credits.length + expenses.length > 2000) throw new BadRequestException('Too many documents for one ZIP; choose a shorter period');
    const files: Record<string, [Uint8Array, { level: 0 }]> = {};
    for (const inv of invoices) files[`sales-invoices/${this.invoices.fileName(inv)}`] = [await this.invoices.pdf(inv), { level: 0 }];
    for (const cn of credits) files[`credit-notes/${this.creditNotes.fileName(cn)}`] = [await this.creditNotes.pdf(cn), { level: 0 }];
    for (const e of expenses) {
      const data = await readFile(join(EXPENSE_BILLS_DIR, e.billFile!)).catch(() => null);
      if (data) files[`expense-bills/${e.spentOn}-${safeName(e.vendorName).slice(0, 40)}-${e.id.slice(0, 8)}-${e.billName}`] = [data, { level: 0 }];
    }
    return { file: Buffer.from(zipSync(files)), name: `auditor-documents-${from}-to-${to}.zip` };
  }

  /** The bill, inline (so the browser can show it); `download` saves it. */
  async bill(id: string): Promise<StreamableFile> {
    const row = await this.find(id);
    if (!row.billFile || !row.billName) throw new NotFoundException('This expense has no bill');
    const path = join(EXPENSE_BILLS_DIR, row.billFile);
    const info = await stat(path).catch(() => null);
    if (!info) throw new NotFoundException('The bill file no longer exists');
    return new StreamableFile(createReadStream(path), {
      type: row.billType ?? 'application/octet-stream',
      disposition: `inline; filename="${row.billName.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(row.billName)}`,
      length: info.size,
    });
  }
}
