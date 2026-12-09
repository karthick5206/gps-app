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
