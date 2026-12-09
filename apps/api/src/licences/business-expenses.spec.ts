import { BusinessExpenseInput, businessExpenseTotals } from '@veetracer/shared';
import { normaliseExpense } from './business-expenses.service';

const base = (over: Partial<BusinessExpenseInput> = {}): BusinessExpenseInput => ({
  spentOn: '2026-12-09',
  category: 'SIM_RECHARGE',
  description: 'Airtel IoT SIM recharge, 10 SIMs',
  vendorName: 'Bharti Airtel Ltd',
  vendorGstin: '',
  vendorStateCode: '33',
  billNumber: 'A-123',
  amountPaise: 118_000,
  gstRatePct: 18,
  amountIncludesGst: true,
  paymentMode: 'UPI',
  paymentReference: '123',
  notes: '',
  ...over,
});

describe('business expenses', () => {
  it('splits input GST like the bill: same state CGST + SGST, other state IGST', () => {
    expect(businessExpenseTotals(base(), '33')).toEqual({ taxablePaise: 100_000, cgstPaise: 9_000, sgstPaise: 9_000, igstPaise: 0, totalPaise: 118_000 });
    expect(businessExpenseTotals(base({ vendorStateCode: '29' }), '33')).toEqual({ taxablePaise: 100_000, cgstPaise: 0, sgstPaise: 0, igstPaise: 18_000, totalPaise: 118_000 });
    expect(businessExpenseTotals(base({ amountIncludesGst: false, amountPaise: 100_000 }), '33').totalPaise).toBe(118_000);
    expect(businessExpenseTotals(base({ gstRatePct: 0 }), '33')).toMatchObject({ taxablePaise: 118_000, totalPaise: 118_000 });
  });

  it('tidies values and refuses bad ones', () => {
    const d = normaliseExpense({ ...base(), vendorName: '  Airtel ', vendorGstin: '' }, '2026-12-09');
    expect(d.vendorName).toBe('Airtel');
    expect(() => normaliseExpense(base({ spentOn: '2026-12-10' }), '2026-12-09')).toThrow('can not be in the future');
    expect(() => normaliseExpense(base({ description: ' ' }), '2026-12-09')).toThrow('Enter what the expense was for');
    expect(() => normaliseExpense(base({ amountPaise: 0 }), '2026-12-09')).toThrow('Enter the amount');
    expect(() => normaliseExpense(base({ vendorGstin: 'BAD' }), '2026-12-09')).toThrow();
    expect(() => normaliseExpense(base({ category: 'X' as never }), '2026-12-09')).toThrow('Choose a category');
  });
});
