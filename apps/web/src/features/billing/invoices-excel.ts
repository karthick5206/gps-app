import { EXPENSE_CATEGORY_LABELS, EXPENSE_PAYMENT_MODE_LABELS, PAYMENT_MODE_LABELS, type BusinessExpenseDto, type CreditNoteDto, type InvoiceDto, type ProformaDto } from '@veetracer/shared';

/** India-time calendar day (DD-MM-YYYY) of an ISO instant, as printed on the invoices. */
export function istDay(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 330 * 60_000);
  return `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;
}

const rs = (paise: number): number => Math.round(paise) / 100;

/**
 * One row per invoice for the Excel download of the invoice list (amounts in rupees as numbers, so the sheet can sum
 * them). Cancelled invoices keep their row with zero amounts, as in the GST summary.
 */
export function invoiceSheetRows(invoices: InvoiceDto[]): Record<string, string | number>[] {
  return invoices.map((inv) => {
    const cancelled = inv.status === 'CANCELLED';
    const amt = (p: number): number => (cancelled ? 0 : rs(p));
    return {
      'Invoice no': inv.number,
      Date: istDay(inv.issuedAt),
      Type: inv.kind === 'GENERAL' ? 'General' : 'Licence',
      Status: cancelled ? 'Cancelled' : inv.paymentMode === 'DUE' ? 'Payment due' : 'Paid',
      Customer: inv.buyerName,
      GSTIN: inv.gstin ?? '',
      'State code': inv.stateCode,
      'Payment mode': inv.paymentMode === 'DUE' ? 'Due' : PAYMENT_MODE_LABELS[inv.paymentMode],
      Reference: inv.paymentReference ?? '',
      'Paid on': istDay(inv.paidAt),
      'Due by': inv.paymentMode === 'DUE' ? istDay(inv.dueAt) : '',
      'Taxable value': amt(inv.taxablePaise),
      CGST: amt(inv.cgstPaise),
      SGST: amt(inv.sgstPaise),
      UTGST: amt(inv.utgstPaise),
      IGST: amt(inv.igstPaise),
      Total: amt(inv.totalPaise),
      Credited: rs(inv.creditedPaise),
      'Cancel reason': cancelled ? (inv.cancelReason ?? '') : '',
    };
  });
}

/** Builds the .xlsx in the browser (SheetJS, loaded on demand) and saves it. */
export async function downloadInvoicesExcel(invoices: InvoiceDto[], fileName: string): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.json_to_sheet(invoiceSheetRows(invoices));
  ws['!cols'] = [18, 12, 9, 12, 40, 17, 10, 14, 20, 12, 12, 14, 11, 11, 11, 11, 13, 11, 30].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Invoices');
  XLSX.writeFile(wb, fileName);
}

/** One row per pro-forma for the Excel download of the pro-forma list. */
export function proformaSheetRows(proformas: ProformaDto[]): Record<string, string | number>[] {
  const status: Record<ProformaDto['status'], string> = { OPEN: 'Payment due', EXPIRED: 'Expired', PAID: 'Paid', CANCELLED: 'Cancelled' };
  return proformas.map((pf) => ({
    'Pro-forma no': pf.number,
    Date: istDay(pf.issuedAt),
    Type: pf.general ? 'General' : 'Licence',
    Customer: pf.buyerName,
    Items: pf.summary,
    Amount: rs(pf.totalPaise),
    Discount: rs(pf.discountPaise),
    'Valid until': istDay(pf.validUntil),
    Status: status[pf.status],
    'Tax invoice': pf.invoiceNumber ?? '',
  }));
}

/** Builds the pro-forma list .xlsx in the browser and saves it. */
export async function downloadProformasExcel(proformas: ProformaDto[], fileName: string): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.json_to_sheet(proformaSheetRows(proformas));
  ws['!cols'] = [20, 12, 9, 40, 50, 13, 11, 12, 12, 18].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Pro-formas');
  XLSX.writeFile(wb, fileName);
}

/** One row per expense (purchase register) for the Excel download of the expense list. */
export function expenseSheetRows(expenses: BusinessExpenseDto[]): Record<string, string | number>[] {
  return expenses.map((e) => ({
    Date: istDay(`${e.spentOn}T12:00:00+05:30`),
    Category: EXPENSE_CATEGORY_LABELS[e.category],
    'Paid to': e.vendorName,
    'Vendor GSTIN': e.vendorGstin,
    'Vendor state': e.vendorStateCode,
    'Bill no': e.billNumber,
    'What for': e.description,
    'Taxable value': rs(e.taxablePaise),
    'GST %': e.gstRatePct,
    CGST: rs(e.cgstPaise),
    SGST: rs(e.sgstPaise),
    IGST: rs(e.igstPaise),
    Total: rs(e.totalPaise),
    'Paid by': EXPENSE_PAYMENT_MODE_LABELS[e.paymentMode],
    Reference: e.paymentReference,
    'Bill attached': e.bill ? 'Yes' : 'No',
    Notes: e.notes,
  }));
}

/** Builds the expense list .xlsx in the browser and saves it. */
export async function downloadExpensesExcel(expenses: BusinessExpenseDto[], fileName: string): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.json_to_sheet(expenseSheetRows(expenses));
  ws['!cols'] = [12, 24, 30, 17, 8, 14, 40, 13, 7, 11, 11, 11, 13, 13, 20, 8, 30].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
  XLSX.writeFile(wb, fileName);
}

/** Totals for the auditor (paise). Cancelled invoices count zero; credit notes reduce sales and output GST. */
export interface AccountsSummary {
  salesTaxable: number;
  outputGst: number;
  creditTaxable: number;
  creditGst: number;
  expenseTaxable: number;
  inputGst: number;
  /** Output GST − credit-note GST − input GST (negative = credit carried forward). */
  gstPayable: number;
  /** Net sales − expenses, both without GST (before tax, depreciation etc.). */
  profitBeforeTax: number;
  salesTotal: number;
  expenseTotal: number;
}

export function accountsSummary(invoices: InvoiceDto[], credits: CreditNoteDto[], expenses: BusinessExpenseDto[]): AccountsSummary {
  const live = invoices.filter((i) => i.status !== 'CANCELLED');
  const gstOf = (x: { cgstPaise: number; sgstPaise: number; igstPaise: number; utgstPaise?: number }) => x.cgstPaise + x.sgstPaise + x.igstPaise + (x.utgstPaise ?? 0);
  const sum = <T>(rows: T[], f: (r: T) => number) => rows.reduce((s, r) => s + f(r), 0);
  const salesTaxable = sum(live, (i) => i.taxablePaise);
  const outputGst = sum(live, gstOf);
  const creditTaxable = sum(credits, (c) => c.taxablePaise);
  const creditGst = sum(credits, gstOf);
  const expenseTaxable = sum(expenses, (e) => e.taxablePaise);
  const inputGst = sum(expenses, gstOf);
  return {
    salesTaxable,
    outputGst,
    creditTaxable,
    creditGst,
    expenseTaxable,
    inputGst,
    gstPayable: outputGst - creditGst - inputGst,
    profitBeforeTax: salesTaxable - creditTaxable - expenseTaxable,
    salesTotal: sum(live, (i) => i.totalPaise) - sum(credits, (c) => c.totalPaise),
    expenseTotal: sum(expenses, (e) => e.totalPaise),
  };
}

/** The auditor pack workbook: Summary, Sales register, Credit notes, Purchase register (expenses). */
export async function downloadAuditorExcel(period: { from: string; to: string }, invoices: InvoiceDto[], credits: CreditNoteDto[], expenses: BusinessExpenseDto[], fileName: string): Promise<void> {
  const XLSX = await import('xlsx');
  const s = accountsSummary(invoices, credits, expenses);
  const summary = [
    ['Period', `${istDay(`${period.from}T12:00:00+05:30`)} to ${istDay(`${period.to}T12:00:00+05:30`)}`],
    [],
    ['Sales (taxable value)', rs(s.salesTaxable)],
    ['Less: credit notes (taxable value)', rs(s.creditTaxable)],
    ['Expenses / purchases (taxable value)', rs(s.expenseTaxable)],
    ['Profit before tax (net sales − expenses, without GST)', rs(s.profitBeforeTax)],
    [],
    ['Output GST on sales', rs(s.outputGst)],
    ['Less: GST on credit notes', rs(s.creditGst)],
    ['Less: input GST on expenses', rs(s.inputGst)],
    ['GST payable (negative = credit)', rs(s.gstPayable)],
    [],
    ['Invoices', invoices.length],
    ['Credit notes', credits.length],
    ['Expenses', expenses.length],
    [],
    ['Prepared from VeeTrax for the auditor. Input GST is as entered from the vendor bills; check it against GSTR-2B before claiming.'],
  ];
  const creditRows = credits.map((c) => ({
    'Credit note no': c.number,
    Date: istDay(c.issuedAt),
    'Against invoice': c.invoiceNumber,
    Customer: c.buyerName,
    GSTIN: c.gstin ?? '',
    Reason: c.reason,
    'Taxable value': rs(c.taxablePaise),
    CGST: rs(c.cgstPaise),
    SGST: rs(c.sgstPaise),
    UTGST: rs(c.utgstPaise),
    IGST: rs(c.igstPaise),
    Total: rs(c.totalPaise),
  }));
  const wb = XLSX.utils.book_new();
  const ws0 = XLSX.utils.aoa_to_sheet(summary);
  ws0['!cols'] = [{ wch: 52 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, ws0, 'Summary');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([...invoices].reverse().map((i) => invoiceSheetRows([i])[0])), 'Sales register');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(creditRows.length ? creditRows : [{ 'Credit note no': 'None in this period' }]), 'Credit notes');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expenses.length ? [...expenses].reverse().map((e) => expenseSheetRows([e])[0]) : [{ Date: 'No expenses in this period' }]), 'Purchase register');
  XLSX.writeFile(wb, fileName);
}

export type Preset = 'this-month' | 'last-month' | 'this-quarter' | 'last-quarter' | 'this-fy' | 'last-fy' | 'custom';

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const span = (y1: number, m1: number, y2: number, m2: number) => ({ from: `${y1}-${pad(m1)}-01`, to: `${y2}-${pad(m2)}-${pad(lastDay(y2, m2))}` });

/** Calendar months / Indian quarters (Apr–Jun, …) / financial years (Apr–Mar), India time. */
export function presetRange(p: Exclude<Preset, 'custom'>, now = Date.now()): { from: string; to: string } {
  const d = new Date(now + 330 * 60_000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const back = (yy: number, mm: number, n: number) => {
    const k = yy * 12 + (mm - 1) - n;
    return [Math.floor(k / 12), (k % 12) + 1] as const;
  };
  if (p === 'this-month') return span(y, m, y, m);
  if (p === 'last-month') {
    const [ly, lm] = back(y, m, 1);
    return span(ly, lm, ly, lm);
  }
  // Indian quarters start in April: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar.
  const qStartMonth = [4, 7, 10, 1][Math.floor(((m + 8) % 12) / 3)];
  const qStartYear = qStartMonth > m ? y - 1 : y;
  if (p === 'this-quarter') {
    const [ey, em] = back(qStartYear, qStartMonth, -2);
    return span(qStartYear, qStartMonth, ey, em);
  }
  if (p === 'last-quarter') {
    const [sy, sm] = back(qStartYear, qStartMonth, 3);
    const [ey, em] = back(qStartYear, qStartMonth, 1);
    return span(sy, sm, ey, em);
  }
  const fyStart = m >= 4 ? y : y - 1;
  if (p === 'this-fy') return span(fyStart, 4, fyStart + 1, 3);
  return span(fyStart - 1, 4, fyStart, 3);
}
