import { PAYMENT_MODE_LABELS, type InvoiceDto, type ProformaDto } from '@veetracer/shared';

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
