import { generalInvoiceTotals, type GeneralGstRate } from './general-invoice';

/**
 * Business expenses of the platform owner (Super Admin → Licences & Invoices → Expenses): rent, salaries, SIM
 * recharges, devices bought, … with the vendor's bill attached. Together with the sales invoices they make the
 * registers and the GST summary handed to the auditor (input GST on expenses vs output GST on sales).
 */
export const EXPENSE_CATEGORIES = [
  'DEVICES',
  'SIM_RECHARGE',
  'SERVER_SOFTWARE',
  'RENT',
  'SALARY',
  'TRAVEL_FUEL',
  'OFFICE',
  'PROFESSIONAL_FEES',
  'MARKETING',
  'BANK_CHARGES',
  'OTHER',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  DEVICES: 'Devices & accessories',
  SIM_RECHARGE: 'SIM cards & recharges',
  SERVER_SOFTWARE: 'Servers, software & internet',
  RENT: 'Rent',
  SALARY: 'Salaries & wages',
  TRAVEL_FUEL: 'Travel & fuel',
  OFFICE: 'Office expenses',
  PROFESSIONAL_FEES: 'Professional fees',
  MARKETING: 'Marketing',
  BANK_CHARGES: 'Bank charges',
  OTHER: 'Other',
};

export const EXPENSE_PAYMENT_MODES = ['UPI', 'BANK_TRANSFER', 'CASH', 'CHEQUE', 'CARD'] as const;
export const EXPENSE_PAYMENT_MODE_LABELS: Record<(typeof EXPENSE_PAYMENT_MODES)[number], string> = {
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  CASH: 'Cash',
  CHEQUE: 'Cheque',
  CARD: 'Card',
};

/** The bill may be a PDF or a photo, at most 10 MB. */
export const EXPENSE_BILL_MAX_BYTES = 10 * 1024 * 1024;

export interface BusinessExpenseInput {
  /** YYYY-MM-DD (India), not in the future. */
  spentOn: string;
  category: ExpenseCategory;
  description: string;
  vendorName: string;
  /** Empty when the vendor is not GST registered. */
  vendorGstin: string;
  /** Vendor state code (CGST + SGST when it is ours, IGST otherwise). */
  vendorStateCode: string;
  billNumber: string;
  /** Amount on the bill in paise: GST inclusive or not, per `amountIncludesGst`. */
  amountPaise: number;
  /** 0 for a bill without GST. */
  gstRatePct: GeneralGstRate;
  amountIncludesGst: boolean;
  paymentMode: (typeof EXPENSE_PAYMENT_MODES)[number];
  paymentReference: string;
  notes: string;
}

export interface BusinessExpenseDto extends BusinessExpenseInput {
  id: string;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  bill: { name: string; type: string; size: number } | null;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessExpenseTotals {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

/** GST of an expense bill (input GST), with the same maths as general invoices. */
export function businessExpenseTotals(e: Pick<BusinessExpenseInput, 'amountPaise' | 'gstRatePct' | 'amountIncludesGst' | 'vendorStateCode'>, ownStateCode: string): BusinessExpenseTotals {
  const t = generalInvoiceTotals([{ quantity: 1, ratePaise: e.amountPaise }], e.gstRatePct, e.amountIncludesGst, e.vendorStateCode || ownStateCode, ownStateCode);
  return { taxablePaise: t.taxablePaise, cgstPaise: t.cgstPaise, sgstPaise: t.sgstPaise, igstPaise: t.igstPaise, totalPaise: t.totalPaise };
}
