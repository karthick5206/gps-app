import { planOccurrence } from '@veetracer/shared';
import { checkJobFields, cleanJobAnswers, jobNumber, missingProof, type JobFieldDef } from '@veetracer/shared';
import { canMove, customerText, fieldsOf, notifyOf, proofOf } from './field-jobs.logic';

describe('field jobs rules', () => {
  it('lets the phone walk the status steps only forward', () => {
    expect(canMove('ASSIGNED', 'ACCEPTED', 'phone')).toBe(true);
    expect(canMove('ACCEPTED', 'ON_THE_WAY', 'phone')).toBe(true);
    expect(canMove('ON_THE_WAY', 'ARRIVED', 'phone')).toBe(true);
    expect(canMove('ARRIVED', 'IN_PROGRESS', 'phone')).toBe(true);
    expect(canMove('IN_PROGRESS', 'COMPLETED', 'phone')).toBe(true);
    expect(canMove('ASSIGNED', 'COMPLETED', 'phone')).toBe(false);
    expect(canMove('COMPLETED', 'IN_PROGRESS', 'phone')).toBe(false);
    expect(canMove('UNASSIGNED', 'ACCEPTED', 'phone')).toBe(false);
  });

  it('lets the admin cancel or close open jobs but never reopen closed ones', () => {
    expect(canMove('ON_THE_WAY', 'CANCELLED', 'admin')).toBe(true);
    expect(canMove('ASSIGNED', 'COMPLETED', 'admin')).toBe(true);
    expect(canMove('COMPLETED', 'ASSIGNED', 'admin')).toBe(false);
    expect(canMove('CANCELLED', 'ASSIGNED', 'admin')).toBe(false);
  });

  it('fills proof and message defaults', () => {
    expect(proofOf({})).toEqual({ photo: 'OPTIONAL', minPhotos: 1, note: 'OPTIONAL', signature: 'OFF', customerOtp: 'OFF', mustBeOnSite: false, placeCheck: 'FLAG' });
    // Old types: mustBeOnSite true → BLOCK; new setting wins.
    expect(proofOf({ mustBeOnSite: true }).placeCheck).toBe('BLOCK');
    expect(proofOf({ placeCheck: 'OFF', mustBeOnSite: true }).placeCheck).toBe('OFF');
    expect(proofOf({ placeCheck: 'BLOCK' }).mustBeOnSite).toBe(true);
    expect(proofOf({ photo: 'REQUIRED', minPhotos: 3, signature: 'bad' }).signature).toBe('OFF');
    expect(notifyOf({ channels: ['SMS', 'FAX'] }).channels).toEqual(['SMS']);
  });

  it('blocks completing until the required proof is there', () => {
    const rules = proofOf({ photo: 'REQUIRED', minPhotos: 2, signature: 'REQUIRED', customerOtp: 'REQUIRED', mustBeOnSite: true });
    expect(missingProof(rules, { photos: 1, note: false, signature: false, otp: false, onSite: false })).toEqual(['2 photos', "the customer's signature", "the customer's code", 'being at the job place']);
    expect(missingProof(rules, { photos: 2, note: false, signature: true, otp: true, onSite: true })).toEqual([]);
    // No position from the phone: not held against them.
    expect(missingProof(proofOf({ mustBeOnSite: true }), { photos: 0, note: false, signature: false, otp: false, onSite: null })).toEqual([]);
  });

  it('checks a job type form and the answers to it', () => {
    const fields: JobFieldDef[] = [
      { id: 'meter', label: 'Meter reading', type: 'NUMBER', required: true },
      { id: 'part', label: 'Part used', type: 'CHOICE', required: false, options: ['Filter', 'Pump'] },
      { id: 'ok', label: 'Working now', type: 'YES_NO', required: true },
    ];
    expect(checkJobFields(fields)).toBeNull();
    expect(checkJobFields([...fields, { id: 'meter', label: 'Again', type: 'TEXT', required: false }])).toMatch(/share the key/);
    expect(checkJobFields([{ id: 'x', label: 'Pick', type: 'CHOICE', required: false, options: [] }])).toMatch(/needs options/);
    expect(cleanJobAnswers(fields, { ok: true }, true).error).toBe('Fill in "Meter reading"');
    expect(cleanJobAnswers(fields, { meter: '1,250', ok: 'yes', part: 'Pump' }, true)).toEqual({ answers: { meter: 1250, ok: true, part: 'Pump' }, error: null });
    expect(cleanJobAnswers(fields, { meter: 5, ok: true, part: 'Belt' }, true).error).toMatch(/valid "Part used"/);
    // Drafts may leave required fields empty.
    expect(cleanJobAnswers(fields, {}, false).error).toBeNull();
    expect(fieldsOf([{ id: 'a', label: 'A', type: 'NOPE' }, { id: 'b', label: 'B', type: 'TEXT' }])).toEqual([{ id: 'b', label: 'B', type: 'TEXT', required: false }]);
  });

  it('numbers jobs and words customer messages', () => {
    expect(jobNumber('SRV', 42)).toBe('SRV-0042');
    expect(customerText('ON_THE_WAY', { company: 'Acme', staff: 'Ravi', job: 'JOB-0001', link: 'https://x/share/t' })).toBe('Acme: Ravi is on the way for JOB-0001. Track: https://x/share/t');
    expect(customerText('COMPLETED', { company: 'Acme', staff: 'Ravi', job: 'JOB-0001', link: null })).toBe('Acme: JOB-0001 is completed by Ravi. Thank you.');
  });

  it('spaces recurring jobs without drifting off the start day', () => {
    expect(planOccurrence('2026-01-31', 'MONTH', 1)).toBe('2026-02-28');
    expect(planOccurrence('2026-01-31', 'MONTH', 2)).toBe('2026-03-31');
    expect(planOccurrence('2026-01-15', 'QUARTER', 3)).toBe('2026-10-15');
    expect(planOccurrence('2026-12-27', 'WEEK', 1)).toBe('2027-01-03');
    expect(planOccurrence('2024-02-29', 'YEAR', 1)).toBe('2025-02-28');
    expect(planOccurrence('2026-06-30', 'HALF_YEAR', 1)).toBe('2026-12-30');
  });
});
