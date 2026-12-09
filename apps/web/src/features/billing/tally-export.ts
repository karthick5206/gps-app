import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, stateByCode, type BusinessExpenseDto, type CreditNoteDto, type ExpenseCategory, type InvoiceDto } from '@veetracer/shared';

/**
 * Tally (TallyPrime / ERP 9) XML for the auditor: Gateway of Tally → Import → Masters, then Import → Transactions with the
 * same file. Accounting-voucher view only (no stock items). Amounts follow Tally's sign rule: debit = negative with
 * ISDEEMEDPOSITIVE Yes, credit = positive with ISDEEMEDPOSITIVE No. Every voucher balances (a paisa difference goes to
 * the Round off ledger).
 */
export interface TallyLedgerNames {
  /** Tally company name (optional; empty = the company open in Tally). */
  company: string;
  sales: string;
  bank: string;
  cash: string;
  outputCgst: string;
  outputSgst: string;
  outputIgst: string;
  inputCgst: string;
  inputSgst: string;
  inputIgst: string;
  roundOff: string;
  /** Expense ledger per category. */
  expense: Record<ExpenseCategory, string>;
}

export const DEFAULT_TALLY_LEDGERS: TallyLedgerNames = {
  company: '',
  sales: 'Sales - GPS Tracking',
  bank: 'Bank of Baroda',
  cash: 'Cash',
  outputCgst: 'Output CGST',
  outputSgst: 'Output SGST',
  outputIgst: 'Output IGST',
  inputCgst: 'Input CGST',
  inputSgst: 'Input SGST',
  inputIgst: 'Input IGST',
  roundOff: 'Round Off',
  expense: Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, EXPENSE_CATEGORY_LABELS[c]])) as Record<ExpenseCategory, string>,
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const amt = (paise: number) => (paise / 100).toFixed(2);
/** YYYYMMDD in India time. */
export const tallyDate = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10).replace(/-/g, '');

interface Entry {
  ledger: string;
  /** Paise; debit > 0, credit < 0. */
  dr: number;
}

function entries(list: Entry[], roundOff: string): Entry[] {
  const kept = list.filter((e) => e.dr !== 0);
  const diff = kept.reduce((s, e) => s + e.dr, 0);
  return diff === 0 ? kept : [...kept, { ledger: roundOff, dr: -diff }];
}

function voucher(type: string, date: string, number: string, party: string | null, narration: string, list: Entry[], roundOff: string): string {
  const rows = entries(list, roundOff)
    .map(
      (e) =>
        `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(e.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${e.dr > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amt(-e.dr)}</AMOUNT></ALLLEDGERENTRIES.LIST>`,
    )
    .join('');
  return (
    `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${type}" ACTION="Create" OBJVIEW="Accounting Voucher View">` +
    `<DATE>${date}</DATE><EFFECTIVEDATE>${date}</EFFECTIVEDATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(number)}</VOUCHERNUMBER>` +
    (party ? `<PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME>` : '') +
    `<NARRATION>${esc(narration)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${rows}</VOUCHER></TALLYMESSAGE>`
  );
}

function ledger(name: string, parent: string, extra = ''): string {
  return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${esc(name)}"><NAME.LIST><NAME>${esc(name)}</NAME></NAME.LIST><PARENT>${esc(parent)}</PARENT>${extra}</LEDGER></TALLYMESSAGE>`;
}

function envelope(report: 'All Masters' | 'Vouchers', company: string, body: string): string {
  const cmp = company.trim() ? `<STATICVARIABLES><SVCURRENTCOMPANY>${esc(company.trim())}</SVCURRENTCOMPANY></STATICVARIABLES>` : '';
  return `<IMPORTDATA><REQUESTDESC><REPORTNAME>${report}</REPORTNAME>${cmp}</REQUESTDESC><REQUESTDATA>${body}</REQUESTDATA></IMPORTDATA>`;
}

const party = (name: string) => name.trim() || 'Unnamed party';
const gstOf = (x: { cgstPaise: number; sgstPaise: number; utgstPaise?: number; igstPaise: number }) => ({ c: x.cgstPaise, s: x.sgstPaise + (x.utgstPaise ?? 0), i: x.igstPaise });

/** The whole Tally file (masters + vouchers) for the period's invoices, credit notes and expenses. */
export function tallyXml(invoices: InvoiceDto[], credits: CreditNoteDto[], expenses: BusinessExpenseDto[], L: TallyLedgerNames): { xml: string; vouchers: number } {
  const live = [...invoices].filter((i) => i.status !== 'CANCELLED').sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
  const masters = new Map<string, string>();
  const addMaster = (name: string, parent: string, extra = '') => {
    if (!masters.has(name)) masters.set(name, ledger(name, parent, extra));
  };
  const partyExtra = (gstin: string | null, state: string) => `<ISBILLWISEON>No</ISBILLWISEON>${gstin ? `<PARTYGSTIN>${esc(gstin)}</PARTYGSTIN><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>` : '<GSTREGISTRATIONTYPE>Unregistered</GSTREGISTRATIONTYPE>'}${stateByCode(state) ? `<LEDSTATENAME>${esc(stateByCode(state)!.name)}</LEDSTATENAME>` : ''}`;
  addMaster(L.sales, 'Sales Accounts');
  addMaster(L.bank, 'Bank Accounts');
  addMaster(L.cash, 'Cash-in-Hand');
  for (const n of [L.outputCgst, L.outputSgst, L.outputIgst, L.inputCgst, L.inputSgst, L.inputIgst]) addMaster(n, 'Duties & Taxes');
  addMaster(L.roundOff, 'Indirect Expenses');
  const cashOrBank = (mode: string) => (mode === 'CASH' ? L.cash : L.bank);

  const vouchers: string[] = [];
  for (const inv of live) {
    const p = party(inv.buyerName);
    addMaster(p, 'Sundry Debtors', partyExtra(inv.gstin, inv.stateCode));
    const g = gstOf(inv);
    const d = tallyDate(inv.issuedAt);
    vouchers.push(
      voucher('Sales', d, inv.number, p, `Invoice ${inv.number}`, [
        { ledger: p, dr: inv.totalPaise },
        { ledger: L.sales, dr: -inv.taxablePaise },
        { ledger: L.outputCgst, dr: -g.c },
        { ledger: L.outputSgst, dr: -g.s },
        { ledger: L.outputIgst, dr: -g.i },
      ], L.roundOff),
    );
    if (inv.paymentMode !== 'DUE' && inv.paidAt) {
      vouchers.push(
        voucher('Receipt', tallyDate(inv.paidAt), `R-${inv.number}`, p, `Received against ${inv.number}${inv.paymentReference ? `, ref ${inv.paymentReference}` : ''} (${inv.paymentMode})`, [
          { ledger: cashOrBank(inv.paymentMode), dr: inv.totalPaise },
          { ledger: p, dr: -inv.totalPaise },
        ], L.roundOff),
      );
    }
  }
  for (const cn of [...credits].sort((a, b) => a.issuedAt.localeCompare(b.issuedAt))) {
    const p = party(cn.buyerName);
    addMaster(p, 'Sundry Debtors', partyExtra(cn.gstin, cn.stateCode));
    const g = gstOf(cn);
    vouchers.push(
      voucher('Credit Note', tallyDate(cn.issuedAt), cn.number, p, `Credit note ${cn.number} against ${cn.invoiceNumber}: ${cn.reason}`, [
        { ledger: L.sales, dr: cn.taxablePaise },
        { ledger: L.outputCgst, dr: g.c },
        { ledger: L.outputSgst, dr: g.s },
        { ledger: L.outputIgst, dr: g.i },
        { ledger: p, dr: -cn.totalPaise },
      ], L.roundOff),
    );
  }
  for (const e of [...expenses].sort((a, b) => a.spentOn.localeCompare(b.spentOn))) {
    const v = party(e.vendorName);
    addMaster(v, 'Sundry Creditors', partyExtra(e.vendorGstin || null, e.vendorStateCode));
    const exp = L.expense[e.category] || EXPENSE_CATEGORY_LABELS[e.category];
    addMaster(exp, e.category === 'DEVICES' ? 'Purchase Accounts' : 'Indirect Expenses');
    const d = e.spentOn.replace(/-/g, '');
    const no = e.billNumber || `EXP-${e.spentOn}-${e.id.slice(0, 6)}`;
    vouchers.push(
      voucher('Journal', d, no, null, `${e.description}${e.billNumber ? ` (bill ${e.billNumber})` : ''}`, [
        { ledger: exp, dr: e.taxablePaise },
        { ledger: L.inputCgst, dr: e.cgstPaise },
        { ledger: L.inputSgst, dr: e.sgstPaise },
        { ledger: L.inputIgst, dr: e.igstPaise },
        { ledger: v, dr: -e.totalPaise },
      ], L.roundOff),
    );
    vouchers.push(
      voucher('Payment', d, `P-${no}`, v, `Paid ${v}${e.paymentReference ? `, ref ${e.paymentReference}` : ''} (${e.paymentMode})`, [
        { ledger: v, dr: e.totalPaise },
        { ledger: cashOrBank(e.paymentMode), dr: -e.totalPaise },
      ], L.roundOff),
    );
  }
  const body =
    `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY>` +
    envelope('All Masters', L.company, [...masters.values()].join('')) +
    envelope('Vouchers', L.company, vouchers.join('')) +
    `</BODY></ENVELOPE>`;
  return { xml: `<?xml version="1.0" encoding="UTF-8"?>\n${body}`, vouchers: vouchers.length };
}
