import pdfmake from 'pdfmake';
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import type { PhoneAttendanceMonthDto } from '@veetracer/shared';
import { setupPdf } from '../reports/report-files';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const hm = (min: number) => (min > 0 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} m` : '—');

/** What a day was, in words, for the PDF. */
export function dayLabel(d: PhoneAttendanceMonthDto['days'][number]): string {
  if (d.holiday && d.status === 'DAY_OFF') return `Holiday: ${d.holiday}`;
  if (d.leave && !d.leaveHalf && d.status === 'DAY_OFF') return d.leave;
  const base = d.status === 'PRESENT' ? 'Present' : d.status === 'LATE' ? 'Late' : d.status === 'ABSENT' ? 'Absent' : d.status === 'DAY_OFF' ? 'Day off' : d.status === 'NOT_ARRIVED' ? 'Not arrived' : 'Upcoming';
  const extras = [d.halfDay ? 'half day' : '', d.leaveHalf && d.leave ? `${d.leave} (half)` : '', d.wfh ? 'work from home' : '', d.tour ? 'on tour' : ''].filter(Boolean);
  return extras.length ? `${base} · ${extras.join(', ')}` : base;
}

/** The employee's own month (Tracker app → Download PDF): totals and one line per day. */
export function monthDocument(m: PhoneAttendanceMonthDto, person: string, company: string): TDocumentDefinitions {
  const [y, mo] = m.month.split('-').map(Number);
  const t = m.totals;
  const totals: [string, string][] = [
    ['Present', String(t.present)],
    ['Late', String(t.late)],
    ['Half day', String(t.halfDay)],
    ['Absent', String(t.absent)],
    ['Leave', String(t.leave ?? 0)],
    ['Work from home', String(t.wfh ?? 0)],
    ['Holidays', String(t.holiday ?? 0)],
  ];
  const worked = m.days.reduce((n, d) => n + d.workedMin, 0);
  const rows: TableCell[][] = [
    [
      { text: 'Date', style: 'th' },
      { text: 'Day', style: 'th' },
      { text: 'Attendance', style: 'th' },
      { text: 'Worked', style: 'th', alignment: 'right' },
      { text: 'Late by', style: 'th', alignment: 'right' },
    ],
    ...m.days.map((d) => [
      d.day.split('-').reverse().join('-'),
      DAYS[new Date(`${d.day}T12:00:00Z`).getUTCDay()],
      dayLabel(d),
      { text: hm(d.workedMin), alignment: 'right' as const },
      { text: d.lateMin > 0 ? `${d.lateMin} min` : '—', alignment: 'right' as const },
    ]),
  ];
  const content: Content[] = [
    { text: `Attendance · ${MONTHS[mo - 1]} ${y}`, style: 'h1' },
    { text: `${person} · ${company}`, style: 'muted', margin: [0, 0, 0, 10] },
    {
      table: { widths: totals.map(() => '*'), body: [totals.map(([k]) => ({ text: k, style: 'th' })), totals.map(([, v]) => ({ text: v, bold: true, fontSize: 12 }))] },
      layout: 'lightHorizontalLines',
      margin: [0, 0, 0, 6],
    },
    { text: `Time worked this month: ${hm(worked)}`, margin: [0, 0, 0, 10] },
    { table: { headerRows: 1, widths: [60, 30, '*', 60, 50], body: rows }, layout: 'lightHorizontalLines' },
    { text: `Up to ${m.days.length ? m.days[m.days.length - 1].day.split('-').reverse().join('-') : '—'}. From VeeTrax Tracker; your company's records are the final word.`, style: 'muted', margin: [0, 10, 0, 0] },
  ];
  return {
    pageSize: 'A4',
    pageMargins: [36, 36, 36, 36],
    content,
    defaultStyle: { font: 'Roboto', fontSize: 9.5, lineHeight: 1.2 },
    styles: { h1: { fontSize: 16, bold: true }, muted: { color: '#555555' }, th: { bold: true, color: '#333333' } },
  };
}

export async function renderMonthPdf(m: PhoneAttendanceMonthDto, person: string, company: string): Promise<Buffer> {
  setupPdf();
  return pdfmake.createPdf(monthDocument(m, person, company)).getBuffer();
}
