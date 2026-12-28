import { expenseFlags, stamps } from './field-expenses.service';

const base = { id: 'a', objectId: 'o1', day: '2026-12-20', category: 'FUEL', amountPaise: 50000, photoPath: 'x.jpg', createdAt: new Date('2026-12-20T10:00:00Z') };

describe('expenseFlags', () => {
  it('no flags for a normal claim with a bill sent the same day', () => {
    expect(expenseFlags(base, [base])).toEqual([]);
  });
  it('flags a missing bill', () => {
    expect(expenseFlags({ ...base, photoPath: null }, [])).toEqual(['NO_BILL']);
  });
  it('flags a claim sent more than 2 days after the day', () => {
    expect(expenseFlags({ ...base, createdAt: new Date('2026-12-23T10:00:00Z') }, [])).toEqual(['LATE']);
    expect(expenseFlags({ ...base, createdAt: new Date('2026-12-22T10:00:00Z') }, [])).toEqual([]);
  });
  it('flags the same amount for the same thing within 3 days', () => {
    const other = { ...base, id: 'b', day: '2026-12-22' };
    expect(expenseFlags(base, [base, other])).toEqual(['REPEAT']);
    expect(expenseFlags(base, [base, { ...other, day: '2026-12-24' }])).toEqual([]);
    expect(expenseFlags(base, [base, { ...other, objectId: 'o2' }])).toEqual([]);
    expect(expenseFlags(base, [base, { ...other, category: 'FOOD' }])).toEqual([]);
  });
});

describe('stamps', () => {
  it('approve sets the approver, pay keeps it and records the method', () => {
    const a = stamps('APPROVED', { approvedById: null, approvedAt: null }, 'u1', null, null);
    expect(a.approvedById).toBe('u1');
    expect(a.paidAt).toBeNull();
    const when = new Date('2026-12-21T00:00:00Z');
    const p = stamps('PAID', { approvedById: 'u1', approvedAt: when }, 'u2', 'UPI', ' 4512 ');
    expect(p).toMatchObject({ approvedById: 'u1', approvedAt: when, paidById: 'u2', payMethod: 'UPI', payRef: '4512' });
  });
  it('reject or back to waiting clears approval and payment', () => {
    expect(stamps('REJECTED', { approvedById: 'u1', approvedAt: new Date() }, 'u2', null, null)).toMatchObject({ approvedById: null, paidById: null, payMethod: null });
  });
});
