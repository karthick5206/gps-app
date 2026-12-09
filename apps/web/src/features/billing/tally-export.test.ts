import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BusinessExpenseDto, CreditNoteDto, InvoiceDto } from '@veetracer/shared';
import { DEFAULT_TALLY_LEDGERS, tallyDate, tallyXml } from './tally-export.ts';

const inv: InvoiceDto = {
  id: '1', number: 'VES/2026-27/0004', kind: 'GENERAL', status: 'ISSUED', cancelledAt: null, cancelReason: null, editedAt: null,
  issuedAt: '2026-12-08T20:00:00.000Z', buyerName: 'SAIRAM & Co', companyId: null, partnerId: null, gstin: null, stateCode: '33',
  taxablePaise: 169_492, cgstPaise: 15_254, sgstPaise: 15_254, utgstPaise: 0, igstPaise: 0, totalPaise: 200_000,
  paymentMode: 'UPI', paymentReference: '63270269699', paidAt: '2026-12-09T05:00:00.000Z', dueAt: null, emailedAt: null, creditedPaise: 0,
};
const cn: CreditNoteDto = {
  id: 'c', number: 'VES/CN/2026-27/0001', issuedAt: '2026-12-10T05:00:00.000Z', invoiceId: '1', invoiceNumber: inv.number, buyerName: 'SAIRAM & Co',
  companyId: null, partnerId: null, gstin: null, stateCode: '33', reason: 'Returned', taxablePaise: 84_746, cgstPaise: 7_627, sgstPaise: 7_627,
  utgstPaise: 0, igstPaise: 0, totalPaise: 100_000, refundMode: 'UPI', refundReference: null, keepSeatsActive: false, revokedSeats: 1, emailedAt: null,
};
const exp: BusinessExpenseDto = {
  id: 'abcdef123', spentOn: '2026-12-05', category: 'DEVICES', description: 'Teltonika FMB920 x2', vendorName: 'Vendor <One>', vendorGstin: '29ABCDE1234F1Z5',
  vendorStateCode: '29', billNumber: 'B-77', amountPaise: 590_000, gstRatePct: 18, amountIncludesGst: true, paymentMode: 'CASH', paymentReference: '', notes: '',
  taxablePaise: 500_000, cgstPaise: 0, sgstPaise: 0, igstPaise: 90_000, totalPaise: 590_000, bill: null, createdAt: '', updatedAt: '',
};

/** Every voucher's AMOUNTs add up to zero. */
function balances(xml: string) {
  return [...xml.matchAll(/<VOUCHER [\s\S]*?<\/VOUCHER>/g)].map((m) => [...m[0].matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].reduce((s, a) => s + Math.round(Number(a[1]) * 100), 0));
}

test('tallyDate is the India day', () => {
  assert.equal(tallyDate('2026-12-08T20:00:00.000Z'), '20261209');
});

test('sales + receipt + credit note + journal + payment, all balanced and escaped', () => {
  const { xml, vouchers } = tallyXml([inv], [cn], [exp], DEFAULT_TALLY_LEDGERS);
  assert.equal(vouchers, 5);
  for (const type of ['Sales', 'Receipt', 'Credit Note', 'Journal', 'Payment']) assert.ok(xml.includes(`VCHTYPE="${type}"`), type);
  assert.deepEqual(balances(xml), [0, 0, 0, 0, 0]);
  assert.ok(xml.includes('SAIRAM &amp; Co') && xml.includes('Vendor &lt;One&gt;'));
  assert.ok(!xml.includes('SAIRAM & Co'));
  // Party debit on the sale: negative amount, deemed positive.
  assert.match(xml, /<LEDGERNAME>SAIRAM &amp; Co<\/LEDGERNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><AMOUNT>-2000.00<\/AMOUNT>/);
  assert.match(xml, /<LEDGERNAME>Sales - GPS Tracking<\/LEDGERNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE><AMOUNT>1694.92<\/AMOUNT>/);
  // Zero GST lines are left out; IGST expense goes to Input IGST; cash payment to the Cash ledger; devices are purchases.
  assert.ok(!xml.includes('<LEDGERNAME>Output IGST</LEDGERNAME>'));
  assert.match(xml, /<LEDGERNAME>Input IGST<\/LEDGERNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><AMOUNT>-900.00<\/AMOUNT>/);
  assert.match(xml, /<LEDGERNAME>Cash<\/LEDGERNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE><AMOUNT>5900.00<\/AMOUNT>/);
  assert.ok(xml.includes('<PARENT>Purchase Accounts</PARENT>'));
  assert.ok(xml.includes('<PARTYGSTIN>29ABCDE1234F1Z5</PARTYGSTIN>') && xml.includes('<LEDSTATENAME>Karnataka</LEDSTATENAME>'));
});

test('cancelled and unpaid invoices', () => {
  const { xml, vouchers } = tallyXml([{ ...inv, status: 'CANCELLED' }, { ...inv, number: 'X/2', paymentMode: 'DUE', paidAt: null }], [], [], DEFAULT_TALLY_LEDGERS);
  assert.equal(vouchers, 1);
  assert.ok(xml.includes('<VOUCHERNUMBER>X/2</VOUCHERNUMBER>') && !xml.includes('VCHTYPE="Receipt"'));
});

test('a paisa difference goes to Round off', () => {
  const { xml } = tallyXml([{ ...inv, totalPaise: 200_001 }], [], [], DEFAULT_TALLY_LEDGERS);
  assert.deepEqual(balances(xml), [0, 0]);
  assert.match(xml, /<LEDGERNAME>Round Off<\/LEDGERNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE><AMOUNT>0.01<\/AMOUNT>/);
});

test('company name goes in the import header', () => {
  const { xml } = tallyXml([inv], [], [], { ...DEFAULT_TALLY_LEDGERS, company: 'Vibhav Enterprise Solutions' });
  assert.equal(xml.match(/<SVCURRENTCOMPANY>Vibhav Enterprise Solutions<\/SVCURRENTCOMPANY>/g)?.length, 2);
});
