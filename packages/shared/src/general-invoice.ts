// General (free-form) GST tax invoices: devices, installation, other solutions. Super Admin fills in the buyer and the
// lines; the invoice takes the next number of the same series as licence invoices (InvoiceCounter).
import { gstLine, type GstLine, type OfflinePaymentMode, type TaxKind, taxKind } from './licences';

/** GST rates a general invoice can use (one rate per invoice). */
export const GENERAL_GST_RATES = [0, 5, 12, 18, 28] as const;
export type GeneralGstRate = (typeof GENERAL_GST_RATES)[number];

export const GENERAL_INVOICE_MAX_LINES = 50;

export interface GeneralInvoiceLineInput {
  description: string;
  /** HSN (goods) or SAC (services) code; may be empty. */
  hsnSac: string;
  /** Up to 3 decimals (e.g. 2.5 metres); unit as text, e.g. "Nos". */
  quantity: number;
  unit: string;
  /** Price of one unit in paise: GST inclusive or exclusive, per `ratesIncludeGst`. */
  ratePaise: number;
}

export interface GeneralInvoiceBuyer {
  name: string;
  /** One address line per row. */
  address: string;
  city: string;
  stateCode: string;
  pin: string;
  gstin: string;
  email: string;
}

export interface GeneralInvoiceInput {
  /** Optional link to a customer company (the invoice then also shows in its Billing page). */
  companyId: string | null;
  buyer: GeneralInvoiceBuyer;
  lines: GeneralInvoiceLineInput[];
  gstRatePct: GeneralGstRate;
  ratesIncludeGst: boolean;
  /** Invoice date YYYY-MM-DD (India time): not in the future, not before the last invoice. */
  issuedOn: string;
  /** How it was paid, or DUE: issued before payment (record the payment on the invoice later). */
  paymentMode: OfflinePaymentMode | 'DUE';
  paymentReference: string;
  /** Paid invoices: payment date YYYY-MM-DD. */
  paidOn: string;
  /** DUE invoices: pay-by date YYYY-MM-DD (not before the invoice date). */
  dueOn: string;
  /** Printed under the lines (e.g. warranty, delivery note no.). */
  notes: string;
  /** E-mail the PDF to the buyer (and the accounts copy) after issuing. */
  sendEmail: boolean;
}

/** General pro-forma (any items, before payment; not a tax invoice). Same lines and buyer as a general invoice. */
export interface GeneralProformaInput {
  companyId: string | null;
  buyer: GeneralInvoiceBuyer;
  lines: GeneralInvoiceLineInput[];
  gstRatePct: GeneralGstRate;
  ratesIncludeGst: boolean;
  notes: string;
  /** Days the quote stays valid (1-365). */
  validDays: number;
}

/** Default validity of a new general pro-forma (days). */
export const GENERAL_PROFORMA_VALID_DAYS = 15;

/** Record the payment of a DUE general invoice. */
export interface InvoicePaymentInput {
  paymentMode: OfflinePaymentMode;
  paymentReference: string;
  paidOn: string;
}

export interface GeneralInvoiceLineAmounts extends GstLine {
  /** quantity × rate as entered (paise). */
  enteredPaise: number;
}

export interface GeneralInvoiceTotals extends GstLine {
  kind: TaxKind;
  lines: GeneralInvoiceLineAmounts[];
}

/**
 * GST of a general invoice, the same on the page and on the server. Rates with GST: each line is split like licence
 * invoices (taxable = total / (1 + rate)). Rates without GST: the entered value is the taxable value and GST is added
 * (CGST gets the odd paisa). Totals are sums of the lines.
 */
export function generalInvoiceTotals(lines: Pick<GeneralInvoiceLineInput, 'quantity' | 'ratePaise'>[], ratePct: number, ratesIncludeGst: boolean, supplierStateCode: string, buyerStateCode: string): GeneralInvoiceTotals {
  const kind = taxKind(supplierStateCode, buyerStateCode);
  const out = lines.map((l): GeneralInvoiceLineAmounts => {
    const enteredPaise = Math.round(l.quantity * l.ratePaise);
    if (ratesIncludeGst) return { enteredPaise, ...gstLine(enteredPaise, ratePct, kind) };
    const tax = Math.round((enteredPaise * ratePct) / 100);
    const totalPaise = enteredPaise + tax;
    if (kind === 'IGST') return { enteredPaise, totalPaise, taxablePaise: enteredPaise, cgstPaise: 0, sgstPaise: 0, igstPaise: tax };
    const cgstPaise = Math.ceil(tax / 2);
    return { enteredPaise, totalPaise, taxablePaise: enteredPaise, cgstPaise, sgstPaise: tax - cgstPaise, igstPaise: 0 };
  });
  const sum = (k: keyof GstLine) => out.reduce((s, l) => s + l[k], 0);
  return { kind, lines: out, totalPaise: sum('totalPaise'), taxablePaise: sum('taxablePaise'), cgstPaise: sum('cgstPaise'), sgstPaise: sum('sgstPaise'), igstPaise: sum('igstPaise') };
}

// ───────────── Recurring general invoices ─────────────

export const RECURRING_FREQUENCIES = ['MONTHLY', 'YEARLY'] as const;
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];
export type RecurringStatus = 'ACTIVE' | 'PAUSED' | 'ENDED';

/** What every invoice of a schedule repeats: buyer, lines, GST and notes (dates and payment come from the schedule). */
export type RecurringTemplate = Pick<GeneralInvoiceInput, 'companyId' | 'buyer' | 'lines' | 'gstRatePct' | 'ratesIncludeGst' | 'notes' | 'sendEmail'>;

export interface RecurringInvoiceInput {
  /** Shown in the list, e.g. "Glens – monthly support". */
  name: string;
  template: RecurringTemplate;
  frequency: RecurringFrequency;
  /** Date of the first invoice (YYYY-MM-DD); later ones fall on the same day of the month (end of month if shorter). */
  startOn: string;
  /** No invoice is dated after this day (YYYY-MM-DD). */
  endOn: string;
  /** Each invoice is "payment due" this many days after its date (0 = same day). */
  dueDays: number;
}

export interface RecurringInvoiceDto extends RecurringInvoiceInput {
  id: string;
  status: RecurringStatus;
  /** Date of the next invoice, null when finished. */
  nextOn: string | null;
  issuedCount: number;
  lastInvoiceNumber: string | null;
  lastError: string | null;
  /** GST-inclusive total of one invoice (paise). */
  totalPaise: number;
  createdAt: string;
}

/** The date `k` periods after `startOn` (same day of the month; the last day when the month is shorter). */
export function recurringDate(startOn: string, frequency: RecurringFrequency, k: number): string {
  const [y, m, d] = startOn.split('-').map(Number);
  const months = (m - 1) + k * (frequency === 'YEARLY' ? 12 : 1);
  const year = y + Math.floor(months / 12);
  const month = months % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
