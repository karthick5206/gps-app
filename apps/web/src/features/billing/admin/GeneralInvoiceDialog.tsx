import { useMutation, useQuery } from '@tanstack/react-query';
import {
  GENERAL_GST_RATES,
  GENERAL_PROFORMA_VALID_DAYS,
  generalInvoiceTotals,
  INDIAN_STATES,
  OFFLINE_PAYMENT_MODES,
  PAYMENT_MODE_LABELS,
  toPaise,
  type BillingProfileDto,
  type GeneralInvoiceInput,
  type GeneralProformaInput,
  type InvoiceDto,
  type InvoicingSettingsDto,
  type OfflinePaymentMode,
  type ProformaDto,
  type RecurringFrequency,
  type RecurringInvoiceDto,
  type RecurringInvoiceInput,
} from '@veetracer/shared';
import { EyeIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Combobox } from '@/components/ui/multi-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { api, errorMessage, fetchBlob } from '@/lib/api';
import { rupees } from '../shared';
import type { PoolRow } from './AdminPoolsTab';

interface LineForm {
  description: string;
  hsnSac: string;
  quantity: string;
  unit: string;
  /** Rupees, as typed. */
  rate: string;
}

interface FormState {
  companyId: string | null;
  buyer: GeneralInvoiceInput['buyer'];
  lines: LineForm[];
  gstRatePct: number;
  ratesIncludeGst: boolean;
  notes: string;
  sendEmail: boolean;
  issuedOn: string;
  paymentMode: OfflinePaymentMode | 'DUE';
  paymentReference: string;
  paidOn: string;
  dueOn: string;
  // Recurring schedules only.
  name: string;
  frequency: RecurringFrequency;
  startOn: string;
  endOn: string;
  dueDays: string;
  // Pro-formas only.
  validDays: string;
}

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const emptyLine = (): LineForm => ({ description: '', hsnSac: '', quantity: '1', unit: 'Nos', rate: '' });
const rupeeText = (paise: number) => (paise / 100).toFixed(2).replace(/\.00$/, '');

function blank(): FormState {
  const d = today();
  return {
    companyId: null,
    buyer: { name: '', address: '', city: '', stateCode: '33', pin: '', gstin: '', email: '' },
    lines: [emptyLine()],
    gstRatePct: 18,
    ratesIncludeGst: false,
    notes: '',
    sendEmail: false,
    issuedOn: d,
    paymentMode: 'DUE',
    paymentReference: '',
    paidOn: d,
    dueOn: addDays(d, 7),
    name: '',
    frequency: 'MONTHLY',
    startOn: d,
    endOn: '',
    dueDays: '7',
    validDays: String(GENERAL_PROFORMA_VALID_DAYS),
  };
}

function fromInput(i: GeneralInvoiceInput): Partial<FormState> {
  return {
    companyId: i.companyId,
    buyer: i.buyer,
    lines: i.lines.map((l) => ({ description: l.description, hsnSac: l.hsnSac, quantity: String(l.quantity), unit: l.unit, rate: rupeeText(l.ratePaise) })),
    gstRatePct: i.gstRatePct,
    ratesIncludeGst: i.ratesIncludeGst,
    notes: i.notes,
    sendEmail: i.sendEmail,
  };
}

const linesOut = (f: FormState) => f.lines.map((l) => ({ description: l.description, hsnSac: l.hsnSac, quantity: Number(l.quantity), unit: l.unit, ratePaise: toPaise(Number(l.rate || 0)) }));

function invoiceBody(f: FormState): GeneralInvoiceInput {
  return {
    companyId: f.companyId,
    buyer: f.buyer,
    lines: linesOut(f),
    gstRatePct: f.gstRatePct as GeneralInvoiceInput['gstRatePct'],
    ratesIncludeGst: f.ratesIncludeGst,
    issuedOn: f.issuedOn,
    paymentMode: f.paymentMode,
    paymentReference: f.paymentReference,
    paidOn: f.paymentMode === 'DUE' ? '' : f.paidOn,
    dueOn: f.paymentMode === 'DUE' ? f.dueOn : '',
    notes: f.notes,
    sendEmail: f.sendEmail,
  };
}

function proformaBody(f: FormState): GeneralProformaInput {
  const { companyId, buyer, lines, gstRatePct, ratesIncludeGst, notes } = invoiceBody(f);
  return { companyId, buyer, lines, gstRatePct, ratesIncludeGst, notes, validDays: Number(f.validDays) };
}

function scheduleBody(f: FormState): RecurringInvoiceInput {
  const { companyId, buyer, lines, gstRatePct, ratesIncludeGst, notes, sendEmail } = invoiceBody(f);
  return { name: f.name, template: { companyId, buyer, lines, gstRatePct, ratesIncludeGst, notes, sendEmail }, frequency: f.frequency, startOn: f.startOn, endOn: f.endOn, dueDays: Number(f.dueDays) };
}

export type GeneralInvoiceMode =
  | { kind: 'new' }
  | { kind: 'edit'; invoice: InvoiceDto }
  | { kind: 'schedule'; schedule: RecurringInvoiceDto | null }
  /** New (null) or edit a general pro-forma. */
  | { kind: 'proforma'; proforma: ProformaDto | null }
  /** Payment received for a general pro-forma: issue its tax invoice. */
  | { kind: 'convert'; proforma: ProformaDto };

/**
 * Super Admin: a general GST invoice (devices, installation, other solutions) — new, correcting an issued one (same
 * number), or the template of a monthly / yearly schedule. The live totals use the same GST maths as the server.
 */
export function GeneralInvoiceDialog({ mode, pools, onClose, onSaved }: { mode: GeneralInvoiceMode; pools: PoolRow[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState<FormState>(() => {
    if (mode.kind === 'schedule' && mode.schedule) {
      const s = mode.schedule;
      return { ...blank(), ...fromInput({ ...s.template, issuedOn: '', paymentMode: 'DUE', paymentReference: '', paidOn: '', dueOn: '' }), name: s.name, frequency: s.frequency, startOn: s.startOn, endOn: s.endOn, dueDays: String(s.dueDays) };
    }
    return blank();
  });
  const [preview, setPreview] = useState<string | null>(null);
  const set = (patch: Partial<FormState>) => setF((s) => ({ ...s, ...patch }));
  const setBuyer = (patch: Partial<FormState['buyer']>) => setF((s) => ({ ...s, buyer: { ...s.buyer, ...patch } }));
  const setLine = (i: number, patch: Partial<LineForm>) => setF((s) => ({ ...s, lines: s.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) }));

  // Editing: load the stored values.
  const editId = mode.kind === 'edit' ? mode.invoice.id : null;
  const existing = useQuery({
    queryKey: ['licences', 'admin', 'general', editId],
    enabled: !!editId,
    queryFn: ({ signal }) => api.get<GeneralInvoiceInput & { number: string }>(`/licences/admin/invoices/${editId}/general`, undefined, signal),
  });
  const proformaId = mode.kind === 'convert' ? mode.proforma.id : mode.kind === 'proforma' && mode.proforma ? mode.proforma.id : null;
  const existingPf = useQuery({
    queryKey: ['licences', 'admin', 'proforma-general', proformaId],
    enabled: !!proformaId,
    queryFn: ({ signal }) => api.get<GeneralProformaInput & { number: string }>(`/licences/admin/proformas/${proformaId}/general`, undefined, signal),
  });
  useEffect(() => {
    const d = existingPf.data;
    if (!d) return;
    const base = { ...fromInput({ ...d, issuedOn: '', paymentMode: 'DUE', paymentReference: '', paidOn: '', dueOn: '', sendEmail: false }), validDays: String(d.validDays) };
    // Converting: paid today by default (the usual case: the payment has just come in).
    setF((s) => ({ ...s, ...base, ...(mode.kind === 'convert' ? { paymentMode: 'UPI' as const, issuedOn: today(), paidOn: today() } : {}) }));
  }, [existingPf.data, mode.kind]);
  useEffect(() => {
    const d = existing.data;
    if (d) setF((s) => ({ ...s, ...fromInput(d), sendEmail: false, issuedOn: d.issuedOn, paymentMode: d.paymentMode, paymentReference: d.paymentReference, paidOn: d.paidOn || today(), dueOn: d.dueOn || addDays(d.issuedOn, 7) }));
  }, [existing.data]);

  // Supplier state (for CGST+SGST vs IGST in the live totals); Tamil Nadu when settings are not readable.
  const settings = useQuery({ queryKey: ['licences', 'settings', 'invoicing'], queryFn: ({ signal }) => api.get<InvoicingSettingsDto>('/licences/settings/invoicing', undefined, signal), retry: false });
  const supplierState = settings.data?.stateCode ?? '33';
  const totals = useMemo(
    () => generalInvoiceTotals(f.lines.map((l) => ({ quantity: Number(l.quantity) || 0, ratePaise: toPaise(Number(l.rate) || 0) })), f.gstRatePct, f.ratesIncludeGst, supplierState, f.buyer.stateCode),
    [f.lines, f.gstRatePct, f.ratesIncludeGst, supplierState, f.buyer.stateCode],
  );

  const companies = pools.filter((p) => p.kind === 'COMPANY');
  const pickCompany = useMutation({
    mutationFn: (id: string) => api.get<{ billing: BillingProfileDto }>(`/licences/admin/pools/company/${id}`),
    onSuccess: ({ billing: b }, id) => {
      set({ companyId: id });
      if (b.billingName) setBuyer({ name: b.billingName, address: b.address, city: b.city, stateCode: b.stateCode || '33', pin: b.pin, gstin: b.gstin, email: b.email });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const showPreview = useMutation({
    mutationFn: () => mode.kind === 'proforma' ? fetchBlob('/licences/admin/proformas/general/preview', proformaBody(f)) : fetchBlob('/licences/admin/invoices/general/preview', invoiceBody(mode.kind === 'schedule' ? { ...f, issuedOn: f.startOn <= today() ? f.startOn : today(), paymentMode: 'DUE', dueOn: addDays(f.startOn <= today() ? f.startOn : today(), Number(f.dueDays) || 0) } : f)),
    onSuccess: (blob) => {
      if (blob.type !== 'application/pdf') {
        void blob.text().then((txt) => {
          try {
            toast.error((JSON.parse(txt) as { message?: string }).message ?? txt);
          } catch {
            toast.error(txt);
          }
        });
        return;
      }
      setPreview(URL.createObjectURL(blob));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const save = useMutation({
    mutationFn: async () => {
      if (mode.kind === 'new') return api.post<InvoiceDto>('/licences/admin/invoices/general', invoiceBody(f));
      if (mode.kind === 'edit') return api.put<InvoiceDto>(`/licences/admin/invoices/${mode.invoice.id}/general`, invoiceBody(f));
      if (mode.kind === 'convert') return api.post<InvoiceDto>(`/licences/admin/proformas/${mode.proforma.id}/convert`, invoiceBody(f));
      if (mode.kind === 'proforma') {
        return mode.proforma
          ? api.put<{ number: string }>(`/licences/admin/proformas/${mode.proforma.id}/general`, proformaBody(f))
          : api.post<{ number: string }>('/licences/admin/proformas/general', proformaBody(f));
      }
      if (mode.schedule) return api.put<RecurringInvoiceDto>(`/licences/admin/recurring-invoices/${mode.schedule.id}`, scheduleBody(f));
      return api.post<RecurringInvoiceDto>('/licences/admin/recurring-invoices', scheduleBody(f));
    },
    onSuccess: (r) => {
      if (mode.kind === 'schedule') toast.success(t('Schedule saved'));
      else if (mode.kind === 'proforma') toast.success(t('Pro-forma {{number}} saved', { number: (r as { number: string }).number }));
      else toast.success(t('Invoice {{number}} saved', { number: (r as InvoiceDto).number }));
      onSaved();
      onClose();
    },
  });

  const schedule = mode.kind === 'schedule';
  const proforma = mode.kind === 'proforma';
  const title =
    mode.kind === 'proforma'
      ? mode.proforma
        ? t('Edit pro-forma {{number}}', { number: mode.proforma.number })
        : t('New pro-forma')
      : mode.kind === 'convert'
        ? t('Tax invoice for pro-forma {{number}}', { number: mode.proforma.number })
        : mode.kind === 'new' ? t('New invoice') : mode.kind === 'edit' ? t('Edit invoice {{number}}', { number: mode.invoice.number }) : mode.schedule ? t('Edit recurring invoice') : t('New recurring invoice');
  const ready = (!editId || !!existing.data) && (!proformaId || !!existingPf.data);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {proforma
              ? t('A quote before payment, not a tax invoice: any items, for a customer company or anyone. Numbered in the pro-forma series. It is not e-mailed.')
              : mode.kind === 'convert'
                ? t('The payment has come in: issue the GST tax invoice (next number of the invoice series). The pro-forma is marked Paid and linked to it.')
                : schedule
              ? t('Each invoice is issued automatically on its date as "payment due", with the next number of the invoice series.')
              : mode.kind === 'edit'
                ? t('The invoice keeps its number. The PDF is made again; the old version stays in the audit log.')
                : t('Devices, installation and other solutions. The invoice takes the next number of the same series as licence invoices.')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5">
          {existing.isError && <FormError message={errorMessage(existing.error)} />}
          {existingPf.isError && <FormError message={errorMessage(existingPf.error)} />}
          {!ready ? (
            <Skeleton className="h-96" />
          ) : (
            <>
              {schedule && (
                <section className="grid gap-3 sm:grid-cols-5">
                  <Field label={t('Schedule name')} htmlFor="gi-name" required className="sm:col-span-2">
                    <Input id="gi-name" value={f.name} placeholder={t('e.g. Glens – monthly support')} onChange={(e) => set({ name: e.target.value })} />
                  </Field>
                  <Field label={t('Repeat')}>
                    <Select value={f.frequency} disabled={!!mode.schedule} onValueChange={(v) => set({ frequency: v as RecurringFrequency })}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="MONTHLY">{t('Every month')}</SelectItem>
                        <SelectItem value="YEARLY">{t('Every year')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label={t('First invoice date')} htmlFor="gi-start" required>
                    <Input id="gi-start" type="date" value={f.startOn} disabled={!!mode.schedule} onChange={(e) => set({ startOn: e.target.value })} />
                  </Field>
                  <Field label={t('Last invoice on or before')} htmlFor="gi-end" required>
                    <Input id="gi-end" type="date" value={f.endOn} onChange={(e) => set({ endOn: e.target.value })} />
                  </Field>
                  <Field label={t('Payment due after (days)')} htmlFor="gi-due-days">
                    <Input id="gi-due-days" type="number" min={0} max={365} value={f.dueDays} onChange={(e) => set({ dueDays: e.target.value })} />
                  </Field>
                </section>
              )}

              <section className="space-y-3">
                <h3 className="text-sm font-semibold">{t('Bill to')}</h3>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label={t('Customer company (optional)')} hint={t('Fills the billing details; the invoice also shows on its Billing page.')}>
                    <Combobox
                      value={f.companyId}
                      onChange={(v) => (v ? pickCompany.mutate(v) : set({ companyId: null }))}
                      options={companies.map((p) => ({ value: p.id, label: p.name }))}
                      placeholder={t('Not linked')}
                    />
                  </Field>
                  <Field label={t('Name')} htmlFor="gi-bname" required className="sm:col-span-2">
                    <Input id="gi-bname" value={f.buyer.name} onChange={(e) => setBuyer({ name: e.target.value })} />
                  </Field>
                  <Field label={t('Address')} htmlFor="gi-addr" required className="sm:col-span-3">
                    <Textarea id="gi-addr" rows={2} value={f.buyer.address} onChange={(e) => setBuyer({ address: e.target.value })} />
                  </Field>
                  <Field label={t('City')} htmlFor="gi-city">
                    <Input id="gi-city" value={f.buyer.city} onChange={(e) => setBuyer({ city: e.target.value })} />
                  </Field>
                  <Field label={t('State')} required>
                    <Select value={f.buyer.stateCode} onValueChange={(v) => setBuyer({ stateCode: v })}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {INDIAN_STATES.map((s) => (
                          <SelectItem key={s.code} value={s.code}>
                            {s.name} ({s.code})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label={t('PIN code')} htmlFor="gi-pin">
                    <Input id="gi-pin" inputMode="numeric" maxLength={6} value={f.buyer.pin} onChange={(e) => setBuyer({ pin: e.target.value })} />
                  </Field>
                  <Field label={t('GSTIN')} htmlFor="gi-gstin" hint={t('Leave empty for an unregistered buyer')}>
                    <Input id="gi-gstin" maxLength={15} value={f.buyer.gstin} onChange={(e) => setBuyer({ gstin: e.target.value.toUpperCase() })} />
                  </Field>
                  <Field label={t('E-mail')} htmlFor="gi-email" className="sm:col-span-2">
                    <Input id="gi-email" type="email" value={f.buyer.email} onChange={(e) => setBuyer({ email: e.target.value })} />
                  </Field>
                </div>
              </section>

              <section className="space-y-2">
                <div className="flex flex-wrap items-end gap-3">
                  <h3 className="mr-auto text-sm font-semibold">{t('Items')}</h3>
                  <Field label={t('GST rate')}>
                    <Select value={String(f.gstRatePct)} onValueChange={(v) => set({ gstRatePct: Number(v) })}>
                      <SelectTrigger className="w-24">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {GENERAL_GST_RATES.map((r) => (
                          <SelectItem key={r} value={String(r)}>
                            {r}%
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label={t('Rates are')}>
                    <Select value={f.ratesIncludeGst ? 'incl' : 'excl'} onValueChange={(v) => set({ ratesIncludeGst: v === 'incl' })}>
                      <SelectTrigger className="w-44">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="excl">{t('Without GST (+ GST)')}</SelectItem>
                        <SelectItem value="incl">{t('Including GST')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-xs text-muted-foreground">
                      <tr>
                        <th className="p-2 text-left font-medium">{t('Description')}</th>
                        <th className="w-28 p-2 text-left font-medium">{t('HSN / SAC')}</th>
                        <th className="w-20 p-2 text-left font-medium">{t('Qty')}</th>
                        <th className="w-20 p-2 text-left font-medium">{t('Unit')}</th>
                        <th className="w-32 p-2 text-left font-medium">{t('Rate (₹)')}</th>
                        <th className="w-28 p-2 text-right font-medium">{t('Amount')}</th>
                        <th className="w-10" />
                      </tr>
                    </thead>
                    <tbody>
                      {f.lines.map((l, i) => (
                        <tr key={i} className="border-t align-top">
                          <td className="p-1.5">
                            <Input aria-label={t('Description')} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
                          </td>
                          <td className="p-1.5">
                            <Input aria-label={t('HSN / SAC')} inputMode="numeric" maxLength={8} value={l.hsnSac} onChange={(e) => setLine(i, { hsnSac: e.target.value })} />
                          </td>
                          <td className="p-1.5">
                            <Input aria-label={t('Qty')} type="number" min={0} step="any" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                          </td>
                          <td className="p-1.5">
                            <Input aria-label={t('Unit')} maxLength={12} value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} />
                          </td>
                          <td className="p-1.5">
                            <Input aria-label={t('Rate (₹)')} type="number" min={0} step="0.01" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} />
                          </td>
                          <td className="p-2 text-right tabular-nums">{rupees(totals.lines[i]?.enteredPaise ?? 0)}</td>
                          <td className="p-1.5">
                            <Button size="icon" variant="ghost" aria-label={t('Remove line')} disabled={f.lines.length === 1} onClick={() => set({ lines: f.lines.filter((_, k) => k !== i) })}>
                              <Trash2Icon />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <Button size="sm" variant="outline" disabled={f.lines.length >= 50} onClick={() => set({ lines: [...f.lines, emptyLine()] })}>
                    <PlusIcon />
                    {t('Add line')}
                  </Button>
                  <dl className="grid min-w-64 grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm tabular-nums">
                    <dt className="text-muted-foreground">{t('Taxable value')}</dt>
                    <dd className="text-right">{rupees(totals.taxablePaise)}</dd>
                    {totals.kind === 'IGST' ? (
                      <>
                        <dt className="text-muted-foreground">IGST {f.gstRatePct}%</dt>
                        <dd className="text-right">{rupees(totals.igstPaise)}</dd>
                      </>
                    ) : (
                      <>
                        <dt className="text-muted-foreground">CGST {f.gstRatePct / 2}%</dt>
                        <dd className="text-right">{rupees(totals.cgstPaise)}</dd>
                        <dt className="text-muted-foreground">
                          {totals.kind === 'CGST_UTGST' ? 'UTGST' : 'SGST'} {f.gstRatePct / 2}%
                        </dt>
                        <dd className="text-right">{rupees(totals.sgstPaise)}</dd>
                      </>
                    )}
                    <dt className="font-semibold">{schedule ? t('Total per invoice') : t('Total')}</dt>
                    <dd className="text-right font-semibold">{rupees(totals.totalPaise)}</dd>
                  </dl>
                </div>
              </section>

              {proforma && (
                <section className="grid gap-3 sm:grid-cols-4">
                  <Field label={t('Valid for (days)')} htmlFor="gi-valid" required hint={t('From the pro-forma date')}>
                    <Input id="gi-valid" type="number" min={1} max={365} value={f.validDays} onChange={(e) => set({ validDays: e.target.value })} />
                  </Field>
                </section>
              )}

              {!schedule && !proforma && (
                <section className="grid gap-3 sm:grid-cols-4">
                  <Field label={t('Invoice date')} htmlFor="gi-date" required hint={t('Not before the last invoice; not in the future')}>
                    <Input id="gi-date" type="date" max={today()} value={f.issuedOn} onChange={(e) => set({ issuedOn: e.target.value })} />
                  </Field>
                  <Field label={t('Payment')}>
                    <Select value={f.paymentMode} onValueChange={(v) => set({ paymentMode: v as FormState['paymentMode'] })}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {mode.kind !== 'convert' && <SelectItem value="DUE">{t('Payment due')}</SelectItem>}
                        {OFFLINE_PAYMENT_MODES.map((m) => (
                          <SelectItem key={m} value={m}>
                            {t('Paid')} · {t(PAYMENT_MODE_LABELS[m])}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  {f.paymentMode === 'DUE' ? (
                    <Field label={t('Due by')} htmlFor="gi-due">
                      <Input id="gi-due" type="date" min={f.issuedOn} value={f.dueOn} onChange={(e) => set({ dueOn: e.target.value })} />
                    </Field>
                  ) : (
                    <>
                      <Field label={t('Paid on')} htmlFor="gi-paid">
                        <Input id="gi-paid" type="date" max={today()} value={f.paidOn} onChange={(e) => set({ paidOn: e.target.value })} />
                      </Field>
                      <Field label={t('Reference (UTR / cheque no.)')} htmlFor="gi-ref">
                        <Input id="gi-ref" maxLength={120} value={f.paymentReference} onChange={(e) => set({ paymentReference: e.target.value })} />
                      </Field>
                    </>
                  )}
                </section>
              )}

              <Field label={t('Notes on the invoice (optional)')} htmlFor="gi-notes">
                <Textarea id="gi-notes" rows={2} maxLength={1000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
              </Field>
              <div className={proforma ? 'hidden' : 'flex items-center gap-2'}>
                <Checkbox id="gi-mail" checked={f.sendEmail} onCheckedChange={(v) => set({ sendEmail: v === true })} />
                <Label htmlFor="gi-mail">{schedule ? t('E-mail each invoice to the customer') : mode.kind === 'edit' ? t('E-mail the corrected invoice to the customer') : t('E-mail the invoice to the customer')}</Label>
              </div>
              {save.isError && <FormError message={errorMessage(save.error)} />}
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="outline" disabled={!ready || showPreview.isPending} onClick={() => showPreview.mutate()}>
            {showPreview.isPending ? <Spinner /> : <EyeIcon />}
            {t('Preview')}
          </Button>
          <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner />}
            {mode.kind === 'new' || mode.kind === 'convert' ? t('Issue invoice') : schedule ? t('Save schedule') : proforma && !mode.proforma ? t('Save pro-forma') : t('Save changes')}
          </Button>
        </DialogFooter>
      </DialogContent>
      {preview && (
        <Dialog open onOpenChange={(o) => !o && setPreview(null)}>
          <DialogContent className="max-w-4xl">
            <DialogHeader>
              <DialogTitle>{t('Preview (draft)')}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <iframe title={t('Preview (draft)')} src={preview} className="h-[70vh] w-full rounded-md border" />
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPreview(null)}>
                {t('Close')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Dialog>
  );
}
