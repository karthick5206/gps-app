import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  businessExpenseTotals,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_PAYMENT_MODE_LABELS,
  EXPENSE_PAYMENT_MODES,
  GENERAL_GST_RATES,
  INDIAN_STATES,
  toPaise,
  type BusinessExpenseDto,
  type BusinessExpenseInput,
  type ExpenseCategory,
  type InvoicingSettingsDto,
} from '@veetracer/shared';
import { EyeIcon, FileSpreadsheetIcon, PaperclipIcon, PencilIcon, PlusIcon, ReceiptIcon, Trash2Icon } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { api, errorMessage } from '@/lib/api';
import { downloadExpensesExcel, istDay } from '../invoices-excel';
import { PdfPreviewDialog } from '../PdfPreviewDialog';
import { rupees } from '../shared';

const QUERY = ['licences', 'admin', 'expenses'];
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const ALL = '__all';

interface FormState extends Omit<BusinessExpenseInput, 'amountPaise'> {
  /** Rupees, as typed. */
  amount: string;
}

function blank(): FormState {
  return {
    spentOn: today(),
    category: 'OTHER',
    description: '',
    vendorName: '',
    vendorGstin: '',
    vendorStateCode: '33',
    billNumber: '',
    amount: '',
    gstRatePct: 18,
    amountIncludesGst: true,
    paymentMode: 'UPI',
    paymentReference: '',
    notes: '',
  };
}

function fromDto(e: BusinessExpenseDto): FormState {
  return { ...e, amount: (e.amountPaise / 100).toFixed(2).replace(/\.00$/, '') };
}

/** New / edit an expense, with the vendor bill (optional, PDF or photo). */
function ExpenseDialog({ expense, onClose }: { expense: BusinessExpenseDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [f, setF] = useState<FormState>(() => (expense ? fromDto(expense) : blank()));
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<FormState>) => setF((s) => ({ ...s, ...patch }));
  const settings = useQuery({ queryKey: ['licences', 'settings', 'invoicing'], queryFn: ({ signal }) => api.get<InvoicingSettingsDto>('/licences/settings/invoicing', undefined, signal), retry: false });
  const own = settings.data?.stateCode ?? '33';
  const totals = useMemo(() => businessExpenseTotals({ amountPaise: toPaise(Number(f.amount) || 0), gstRatePct: f.gstRatePct, amountIncludesGst: f.amountIncludesGst, vendorStateCode: f.vendorStateCode }, own), [f.amount, f.gstRatePct, f.amountIncludesGst, f.vendorStateCode, own]);
  const save = useMutation({
    mutationFn: async () => {
      const { amount, ...rest } = f;
      const body: BusinessExpenseInput = { ...rest, amountPaise: toPaise(Number(amount) || 0) };
      const saved = expense ? await api.put<BusinessExpenseDto>(`/licences/admin/expenses/${expense.id}`, body) : await api.post<BusinessExpenseDto>('/licences/admin/expenses', body);
      if (file) {
        const form = new FormData();
        form.append('file', file);
        try {
          await api.upload<BusinessExpenseDto>(`/licences/admin/expenses/${saved.id}/bill`, form);
        } catch (e) {
          toast.error(t('Expense saved, but the bill was not attached: {{error}}', { error: errorMessage(e) }));
        }
      }
      return saved;
    },
    onSuccess: () => {
      toast.success(t('Expense saved'));
      void queryClient.invalidateQueries({ queryKey: QUERY });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{expense ? t('Edit expense') : t('New expense')}</DialogTitle>
          <DialogDescription>{t('A purchase or business cost, with the GST on the vendor bill (input GST). Attaching the bill is optional.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <section className="grid gap-3 sm:grid-cols-3">
            <Field label={t('Date')} htmlFor="ex-date" required>
              <Input id="ex-date" type="date" max={today()} value={f.spentOn} onChange={(e) => set({ spentOn: e.target.value })} />
            </Field>
            <Field label={t('Category')} required>
              <Select value={f.category} onValueChange={(v) => set({ category: v as ExpenseCategory })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPENSE_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {t(EXPENSE_CATEGORY_LABELS[c])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t('Bill / invoice no.')} htmlFor="ex-billno">
              <Input id="ex-billno" maxLength={60} value={f.billNumber} onChange={(e) => set({ billNumber: e.target.value })} />
            </Field>
            <Field label={t('What for')} htmlFor="ex-desc" required className="sm:col-span-3">
              <Input id="ex-desc" maxLength={300} value={f.description} placeholder={t('e.g. 10 Airtel IoT SIM recharges for December')} onChange={(e) => set({ description: e.target.value })} />
            </Field>
          </section>
          <section className="grid gap-3 sm:grid-cols-3">
            <Field label={t('Paid to (vendor)')} htmlFor="ex-vendor" required>
              <Input id="ex-vendor" maxLength={200} value={f.vendorName} onChange={(e) => set({ vendorName: e.target.value })} />
            </Field>
            <Field label={t('Vendor GSTIN')} htmlFor="ex-gstin" hint={t('Empty when not GST registered')}>
              <Input id="ex-gstin" maxLength={15} value={f.vendorGstin} onChange={(e) => set({ vendorGstin: e.target.value.toUpperCase() })} />
            </Field>
            <Field label={t('Vendor state')} required>
              <Select value={f.vendorStateCode} onValueChange={(v) => set({ vendorStateCode: v })}>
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
          </section>
          <section className="grid gap-3 sm:grid-cols-4">
            <Field label={t('Amount (₹)')} htmlFor="ex-amount" required>
              <Input id="ex-amount" type="number" min={0} step="0.01" value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
            </Field>
            <Field label={t('Amount is')}>
              <Select value={f.amountIncludesGst ? 'incl' : 'excl'} onValueChange={(v) => set({ amountIncludesGst: v === 'incl' })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="incl">{t('Including GST (bill total)')}</SelectItem>
                  <SelectItem value="excl">{t('Without GST (+ GST)')}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={t('GST on the bill')}>
              <Select value={String(f.gstRatePct)} onValueChange={(v) => set({ gstRatePct: Number(v) as FormState['gstRatePct'] })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {GENERAL_GST_RATES.map((r) => (
                    <SelectItem key={r} value={String(r)}>
                      {r === 0 ? t('No GST') : `${r}%`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 self-end text-xs tabular-nums">
              <dt className="text-muted-foreground">{t('Taxable value')}</dt>
              <dd className="text-right">{rupees(totals.taxablePaise)}</dd>
              <dt className="text-muted-foreground">{totals.igstPaise ? 'IGST' : 'CGST + SGST'}</dt>
              <dd className="text-right">{rupees(totals.igstPaise || totals.cgstPaise + totals.sgstPaise)}</dd>
              <dt className="font-semibold">{t('Total')}</dt>
              <dd className="text-right font-semibold">{rupees(totals.totalPaise)}</dd>
            </dl>
          </section>
          <section className="grid gap-3 sm:grid-cols-3">
            <Field label={t('Paid by')}>
              <Select value={f.paymentMode} onValueChange={(v) => set({ paymentMode: v as FormState['paymentMode'] })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPENSE_PAYMENT_MODES.map((m) => (
                    <SelectItem key={m} value={m}>
                      {t(EXPENSE_PAYMENT_MODE_LABELS[m])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t('Reference (UTR / cheque no.)')} htmlFor="ex-ref" className="sm:col-span-2">
              <Input id="ex-ref" maxLength={120} value={f.paymentReference} onChange={(e) => set({ paymentReference: e.target.value })} />
            </Field>
          </section>
          <Field label={t('Bill (optional)')} hint={t('PDF or photo, up to 10 MB')}>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                <PaperclipIcon />
                {file ? t('Change file') : expense?.bill ? t('Replace bill') : t('Attach bill')}
              </Button>
              <span className="text-sm text-muted-foreground">{file ? file.name : (expense?.bill?.name ?? t('No file'))}</span>
            </div>
          </Field>
          <Field label={t('Notes (optional)')} htmlFor="ex-notes">
            <Textarea id="ex-notes" rows={2} maxLength={1000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
          {save.isError && <FormError message={errorMessage(save.error)} />}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner />}
            {t('Save expense')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Super Admin → Licences & Invoices → Expenses: business costs with their bills, totals and Excel. */
export function ExpensesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [category, setCategory] = useState<string>(ALL);
  const [editing, setEditing] = useState<BusinessExpenseDto | null | 'new'>(null);
  const [viewing, setViewing] = useState<BusinessExpenseDto | null>(null);
  const query = { from: from || undefined, to: to || undefined, category: category === ALL ? undefined : category };
  const q = useQuery({ queryKey: [...QUERY, query], queryFn: ({ signal }) => api.get<BusinessExpenseDto[]>('/licences/admin/expenses', query, signal) });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/licences/admin/expenses/${id}`),
    onSuccess: () => {
      toast.success(t('Expense deleted'));
      void queryClient.invalidateQueries({ queryKey: QUERY });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const exportExcel = useMutation({
    mutationFn: () => downloadExpensesExcel(q.data ?? [], `expenses${from ? `-from-${from}` : ''}${to ? `-to-${to}` : ''}.xlsx`),
    onError: (err) => toast.error(errorMessage(err)),
  });
  const rows = q.data ?? [];
  const sum = rows.reduce((s, e) => ({ taxable: s.taxable + e.taxablePaise, gst: s.gst + e.cgstPaise + e.sgstPaise + e.igstPaise, total: s.total + e.totalPaise }), { taxable: 0, gst: 0, total: 0 });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('From')} htmlFor="ex-from">
          <Input id="ex-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('To')} htmlFor="ex-to">
          <Input id="ex-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t('Category')} className="min-w-56">
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('All categories')}</SelectItem>
              {EXPENSE_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {t(EXPENSE_CATEGORY_LABELS[c])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {can('sa_licences', 'create') && (
          <Button onClick={() => setEditing('new')}>
            <PlusIcon />
            {t('New expense')}
          </Button>
        )}
        {can('sa_licences', 'export') && (
          <Button variant="outline" disabled={!rows.length || exportExcel.isPending} onClick={() => exportExcel.mutate()}>
            {exportExcel.isPending ? <Spinner /> : <FileSpreadsheetIcon />}
            {t('Download Excel')}
          </Button>
        )}
      </div>
      {q.isError && <FormError message={errorMessage(q.error)} />}
      <Card className="overflow-x-auto p-0">
        {q.isPending ? (
          <Skeleton className="m-4 h-32" />
        ) : !rows.length ? (
          <EmptyState icon={ReceiptIcon} title={t('No expenses yet')} description={t('Record purchases and costs with New expense; attach the bill if you have it.')} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Date')}</TableHead>
                <TableHead>{t('Category')}</TableHead>
                <TableHead>{t('Paid to')}</TableHead>
                <TableHead>{t('What for')}</TableHead>
                <TableHead>{t('Paid by')}</TableHead>
                <TableHead className="text-right">{t('Taxable value')}</TableHead>
                <TableHead className="text-right">{t('GST')}</TableHead>
                <TableHead className="text-right">{t('Total')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap">{istDay(`${e.spentOn}T12:00:00+05:30`)}</TableCell>
                  <TableCell className="min-w-32 whitespace-normal text-sm">{t(EXPENSE_CATEGORY_LABELS[e.category])}</TableCell>
                  <TableCell className="min-w-36 max-w-56 whitespace-normal break-words">
                    {e.vendorName}
                    {e.vendorGstin && <div className="text-xs text-muted-foreground">{e.vendorGstin}</div>}
                  </TableCell>
                  <TableCell className="min-w-56 max-w-80 whitespace-normal break-words text-sm">
                    {e.description}
                    {e.billNumber && <div className="text-xs text-muted-foreground">{t('Bill {{number}}', { number: e.billNumber })}</div>}
                  </TableCell>
                  <TableCell className="min-w-28 max-w-44 whitespace-normal break-all text-sm">
                    {t(EXPENSE_PAYMENT_MODE_LABELS[e.paymentMode])}
                    {e.paymentReference && <div className="text-xs text-muted-foreground">{e.paymentReference}</div>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{rupees(e.taxablePaise)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {rupees(e.cgstPaise + e.sgstPaise + e.igstPaise)}
                    {e.igstPaise > 0 ? <div className="text-xs text-muted-foreground">IGST</div> : e.cgstPaise + e.sgstPaise > 0 ? <div className="text-xs text-muted-foreground">CGST + SGST</div> : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">{rupees(e.totalPaise)}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {e.bill && (
                        <Button size="sm" variant="ghost" onClick={() => setViewing(e)}>
                          <EyeIcon />
                          {t('Bill')}
                        </Button>
                      )}
                      {can('sa_licences', 'edit') && (
                        <Button size="sm" variant="ghost" onClick={() => setEditing(e)}>
                          <PencilIcon />
                          {t('Edit')}
                        </Button>
                      )}
                      {can('sa_licences', 'delete') && (
                        <Button size="icon" variant="ghost" aria-label={t('Delete')} disabled={remove.isPending} onClick={() => window.confirm(t('Delete this expense?')) && remove.mutate(e.id)}>
                          <Trash2Icon />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="bg-muted/40 font-semibold">
                <TableCell colSpan={5}>{t('Total ({{count}})', { count: rows.length })}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(sum.taxable)}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(sum.gst)}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(sum.total)}</TableCell>
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
        )}
      </Card>
      {editing && <ExpenseDialog expense={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {viewing?.bill && <PdfPreviewDialog path={`/licences/admin/expenses/${viewing.id}/bill`} title={t('Bill: {{name}}', { name: viewing.vendorName })} fileName={viewing.bill.name} onClose={() => setViewing(null)} />}
    </div>
  );
}
