import sharp from 'sharp';
import type { JobDetailDto } from '@veetracer/shared';
import { renderJobReport } from './job-report-pdf';

describe('job service report PDF', () => {
  it('renders a completed job with a form, photo and signature', async () => {
    const job = {
      number: 'J-12', title: 'AC service', typeName: 'Service visit', customerName: 'Sri Balaji Traders', contactName: null, address: '12 Anna Salai, Chennai',
      assigneeName: 'Parthan', arrivedAt: '2026-12-27T05:00:00Z', completedAt: '2026-12-27T05:40:00Z', status: 'COMPLETED', statusLabel: 'Completed', onSiteMin: 40,
      description: 'Gas refill', note: 'Filter cleaned', answers: { f1: true, f2: 1500 }, otpVerified: false, rating: 5,
      type: { fields: [{ id: 'f1', label: 'Working after service', type: 'YES_NO' }, { id: 'f2', label: 'Amount', type: 'AMOUNT' }] },
    } as unknown as JobDetailDto;
    const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#88aaff' } }).jpeg().toBuffer();
    const pdf = await renderJobReport(job, 'Demo Services', 'Asia/Kolkata', [
      { kind: 'PHOTO', jpeg, takenAt: '2026-12-27T05:20:00Z' },
      { kind: 'SIGNATURE', jpeg, takenAt: '2026-12-27T05:39:00Z' },
    ]);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
  });
});
