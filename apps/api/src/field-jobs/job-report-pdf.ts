import pdfmake from 'pdfmake';
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { COLLECT_METHOD_LABELS, type JobDetailDto } from '@veetracer/shared';

const inr = (n: number) => `Rs ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
import { setupPdf } from '../reports/report-files';

/** A photo or the signature, already read and resized (JPEG). */
export interface ReportImage {
  kind: 'PHOTO' | 'SIGNATURE';
  jpeg: Buffer;
  takenAt: string;
}

function when(iso: string | null, tz: string): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
}

function answerText(v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

/**
 * The customer's service report for a completed job: who came, when, what was done (form answers and note),
 * photos and the customer's signature. Internal checks (place check, too fast) are not shown to the customer.
 */
export function jobReportDocument(j: JobDetailDto, company: string, tz: string, images: ReportImage[]): TDocumentDefinitions {
  const facts: [string, string][] = [
    ['Job', `${j.number} · ${j.title}`],
    ['Work type', j.typeName],
    ['Customer', j.customerName ?? j.contactName ?? '—'],
    ...(j.address ? ([['Address', j.address]] as [string, string][]) : []),
    ['Done by', j.assigneeName ?? '—'],
    ['Arrived', when(j.arrivedAt, tz)],
    [j.status === 'COMPLETED' ? 'Completed' : 'Status', j.status === 'COMPLETED' ? when(j.completedAt, tz) : j.statusLabel],
    ...(j.onSiteMin !== null ? ([['Time on site', j.onSiteMin >= 60 ? `${Math.floor(j.onSiteMin / 60)} h ${j.onSiteMin % 60} min` : `${j.onSiteMin} min`]] as [string, string][]) : []),
  ];
  const row = ([k, v]: [string, string]): TableCell[] => [{ text: k, style: 'th' }, v];
  const content: Content[] = [
    { columns: [{ text: company, style: 'company' }, { text: 'Service report', style: 'h1', alignment: 'right' }] },
    { canvas: [{ type: 'line', x1: 0, y1: 4, x2: 523, y2: 4, lineWidth: 1, lineColor: '#2563eb' }], margin: [0, 0, 0, 10] },
    { table: { widths: [90, '*'], body: facts.map(row) }, layout: 'lightHorizontalLines', margin: [0, 0, 0, 10] },
  ];
  if (j.description) content.push({ text: 'Work asked for', style: 'h2' }, { text: j.description, margin: [0, 0, 0, 8] });
  if (j.type.fields.length) {
    content.push({ text: 'Details', style: 'h2' }, { table: { widths: [150, '*'], body: j.type.fields.map((f) => row([f.label, answerText(j.answers[f.id])])) }, layout: 'lightHorizontalLines', margin: [0, 0, 0, 8] });
  }
  if (j.note) content.push({ text: 'Notes from our staff', style: 'h2' }, { text: j.note, margin: [0, 0, 0, 8] });
  if (j.orderItems?.length) {
    const total = j.orderItems.reduce((n, x) => n + x.qty * x.rate, 0);
    content.push(
      { text: 'Order', style: 'h2' },
      {
        table: {
          headerRows: 1,
          widths: ['*', 50, 70, 80],
          body: [
            [{ text: 'Item', style: 'th' }, { text: 'Qty', style: 'th', alignment: 'right' }, { text: 'Rate', style: 'th', alignment: 'right' }, { text: 'Amount', style: 'th', alignment: 'right' }],
            ...j.orderItems.map((x) => [x.name, { text: String(x.qty), alignment: 'right' as const }, { text: x.rate ? inr(x.rate) : '—', alignment: 'right' as const }, { text: x.rate ? inr(x.qty * x.rate) : '—', alignment: 'right' as const }]),
            ...(total ? [[{ text: 'Total', bold: true, colSpan: 3 }, '', '', { text: inr(total), bold: true, alignment: 'right' as const }]] : []),
          ],
        },
        layout: 'lightHorizontalLines',
        margin: [0, 0, 0, 8],
      },
    );
  }
  if (j.collected != null) content.push({ text: `Amount received: ${inr(j.collected)}${j.collectMethod ? ` by ${COLLECT_METHOD_LABELS[j.collectMethod]}` : ''}${j.collectRef ? ` (ref ${j.collectRef})` : ''}`, bold: true, margin: [0, 0, 0, 8] });
  const photos = images.filter((i) => i.kind === 'PHOTO').slice(0, 9);
  if (photos.length) {
    content.push({ text: 'Photos', style: 'h2' });
    for (let i = 0; i < photos.length; i += 3) {
      content.push({
        columns: photos.slice(i, i + 3).map((p) => ({ stack: [{ image: `data:image/jpeg;base64,${p.jpeg.toString('base64')}`, fit: [165, 165] }, { text: when(p.takenAt, tz), style: 'muted', fontSize: 7.5 }] })),
        columnGap: 8,
        margin: [0, 0, 0, 8],
      });
    }
  }
  const sig = images.find((i) => i.kind === 'SIGNATURE');
  content.push({ text: "Customer's signature", style: 'h2', margin: [0, 6, 0, 4] });
  content.push(sig ? { image: `data:image/jpeg;base64,${sig.jpeg.toString('base64')}`, fit: [200, 80] } : { text: j.otpVerified ? 'Confirmed by the customer with a one-time code' : 'Not signed', style: 'muted' });
  if (j.rating !== null) content.push({ text: `Customer rating: ${'★'.repeat(j.rating)}${'☆'.repeat(5 - j.rating)}`, margin: [0, 8, 0, 0] });
  content.push({ text: `Report made on ${when(new Date().toISOString(), tz)} from VeeTrax.`, style: 'muted', margin: [0, 14, 0, 0] });
  return {
    pageSize: 'A4',
    pageMargins: [36, 36, 36, 36],
    info: { title: `Service report ${j.number}` },
    content,
    defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.25 },
    styles: { company: { fontSize: 14, bold: true }, h1: { fontSize: 16, bold: true, color: '#2563eb' }, h2: { fontSize: 11.5, bold: true, margin: [0, 4, 0, 4] }, muted: { color: '#555555' }, th: { bold: true, color: '#333333' } },
  };
}

export async function renderJobReport(j: JobDetailDto, company: string, tz: string, images: ReportImage[]): Promise<Buffer> {
  setupPdf();
  return pdfmake.createPdf(jobReportDocument(j, company, tz, images)).getBuffer();
}
