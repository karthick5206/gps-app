import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { InvoiceDto } from '@veetracer/shared';
import { invoiceSheetRows, istDay } from './invoices-excel.ts';

const base: InvoiceDto = {
  id: '1', number: 'VES/2026-27/0004', kind: 'GENERAL', status: 'ISSUED', cancelledAt: null, cancelReason: null, editedAt: null,
  issuedAt: '2026-12-08T20:00:00.000Z', buyerName: 'SAIRAM', companyId: null, partnerId: null, gstin: null, stateCode: '33',
  taxablePaise: 169_492, cgstPaise: 15_254, sgstPaise: 15_254, utgstPaise: 0, igstPaise: 0, totalPaise: 200_000,
  paymentMode: 'UPI', paymentReference: '63270269699', paidAt: '2026-12-09T05:00:00.000Z', dueAt: null, emailedAt: null, creditedPaise: 0,
};

test('istDay prints the India calendar day', () => {
  assert.equal(istDay('2026-12-08T20:00:00.000Z'), '09-12-2026');
  assert.equal(istDay(null), '');
});

test('a paid invoice row has rupee amounts and the payment', () => {
  const [r] = invoiceSheetRows([base]);
  assert.equal(r['Invoice no'], 'VES/2026-27/0004');
  assert.equal(r.Status, 'Paid');
  assert.equal(r['Payment mode'], 'UPI');
  assert.equal(r.Reference, '63270269699');
  assert.equal(r['Taxable value'], 1694.92);
  assert.equal(r.Total, 2000);
});

test('due and cancelled invoices', () => {
  const [due, cancelled] = invoiceSheetRows([
    { ...base, paymentMode: 'DUE', paidAt: null, dueAt: '2026-12-04T06:30:00.000Z' },
    { ...base, status: 'CANCELLED', cancelReason: 'Wrong buyer' },
  ]);
  assert.equal(due.Status, 'Payment due');
  assert.equal(due['Due by'], '04-12-2026');
  assert.equal(cancelled.Status, 'Cancelled');
  assert.equal(cancelled.Total, 0);
  assert.equal(cancelled['Cancel reason'], 'Wrong buyer');
});

test('period presets follow India time, Indian quarters and financial years', async () => {
  const { presetRange } = await import('./invoices-excel.ts');
  const now = Date.parse('2026-12-10T10:00:00+05:30');
  assert.deepEqual(presetRange('this-month', now), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(presetRange('last-month', now), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(presetRange('this-quarter', now), { from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(presetRange('last-quarter', now), { from: '2026-07-01', to: '2026-09-30' });
  assert.deepEqual(presetRange('this-fy', now), { from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual(presetRange('last-fy', now), { from: '2025-04-01', to: '2026-03-31' });
  const feb = Date.parse('2027-02-15T10:00:00+05:30');
  assert.deepEqual(presetRange('this-quarter', feb), { from: '2027-01-01', to: '2027-03-31' });
  assert.deepEqual(presetRange('last-quarter', feb), { from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(presetRange('last-month', Date.parse('2027-01-05T10:00:00+05:30')), { from: '2026-12-01', to: '2026-12-31' });
});

test('auditor summary: cancelled invoices count zero, credit notes and input GST reduce GST payable', async () => {
  const { accountsSummary } = await import('./invoices-excel.ts');
  const credit = { taxablePaise: 10_000, cgstPaise: 900, sgstPaise: 900, utgstPaise: 0, igstPaise: 0, totalPaise: 11_800 };
  const expense = { taxablePaise: 100_000, cgstPaise: 9_000, sgstPaise: 9_000, igstPaise: 0, totalPaise: 118_000 };
  const s = accountsSummary([base, { ...base, id: '2', status: 'CANCELLED' }], [credit as never], [expense as never]);
  assert.equal(s.salesTaxable, 169_492);
  assert.equal(s.outputGst, 30_508);
  assert.equal(s.gstPayable, 30_508 - 1_800 - 18_000);
  assert.equal(s.profitBeforeTax, 169_492 - 10_000 - 100_000);
});
