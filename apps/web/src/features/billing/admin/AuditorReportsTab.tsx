import { useMutation, useQuery } from '@tanstack/react-query';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, type BusinessExpenseDto, type CreditNoteDto, type InvoiceDto } from '@veetracer/shared';
import { FileArchiveIcon, FileCodeIcon, FileSpreadsheetIcon, Settings2Icon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { api, downloadFile, errorMessage } from '@/lib/api';
import { accountsSummary, downloadAuditorExcel, presetRange, type Preset } from '../invoices-excel';
import { rupees } from '../shared';
import { DEFAULT_TALLY_LEDGERS, tallyXml, type TallyLedgerNames } from '../tally-export';

const LEDGERS_KEY = 'veetrax.tallyLedgers';

/** The auditor's Tally ledger names, kept in this browser (defaults fill anything missing). */
function loadLedgers(): TallyLedgerNames {
  try {
    const saved = JSON.parse(localStorage.getItem(LEDGERS_KEY) ?? '{}') as Partial<TallyLedgerNames>;
    return { ...DEFAULT_TALLY_LEDGERS, ...saved, expense: { ...DEFAULT_TALLY_LEDGERS.expense, ...(saved.expense ?? {}) } };
  } catch {
    return DEFAULT_TALLY_LEDGERS;
  }
}

function downloadText(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/xml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function TallyLedgersDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [l, setL] = useState(loadLedgers);
  const text = (key: Exclude<keyof TallyLedgerNames, 'expense'>, label: string) => (
    <Field label={label} htmlFor={`tl-${key}`}>
      <Input id={`tl-${key}`} value={l[key]} onChange={(e) => setL((x) => ({ ...x, [key]: e.target.value }))} />
    </Field>
  );
  const save = () => {
    localStorage.setItem(LEDGERS_KEY, JSON.stringify(l));
    toast.success(t('Tally ledger names saved'));
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('Tally ledger names')}</DialogTitle>
          <DialogDescription>{t("Use the same names as in your auditor's Tally company. Ledgers missing in Tally are created on import; existing ones are used as they are.")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-3 sm:grid-cols-2">
          {text('company', t('Tally company name (optional)'))}
          {text('sales', t('Sales ledger'))}
          {text('bank', t('Bank ledger (UPI, transfer, cheque, card)'))}
          {text('cash', t('Cash ledger'))}
          {text('outputCgst', t('Output CGST'))}
          {text('outputSgst', t('Output SGST'))}
          {text('outputIgst', t('Output IGST'))}
          {text('inputCgst', t('Input CGST'))}
          {text('inputSgst', t('Input SGST'))}
          {text('inputIgst', t('Input IGST'))}
          {text('roundOff', t('Round off'))}
          <h4 className="pt-2 text-sm font-semibold sm:col-span-2">{t('Expense ledgers')}</h4>
          {EXPENSE_CATEGORIES.map((c) => (
            <Field key={c} label={t(EXPENSE_CATEGORY_LABELS[c])} htmlFor={`tl-exp-${c}`}>
              <Input id={`tl-exp-${c}`} value={l.expense[c]} onChange={(e) => setL((x) => ({ ...x, expense: { ...x.expense, [c]: e.target.value } }))} />
            </Field>
          ))}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setL(DEFAULT_TALLY_LEDGERS)}>
            {t('Reset to defaults')}
          </Button>
          <Button onClick={save}>{t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Super Admin → Licences & Invoices → Reports: the auditor pack (registers in Excel, documents in a ZIP). */
export function AuditorReportsTab() {
  const { t } = useTranslation();
  const [preset, setPreset] = useState<Preset>('last-month');
  const [custom, setCustom] = useState(() => presetRange('this-month'));
  const range = preset === 'custom' ? custom : presetRange(preset);
  const ok = !!range.from && !!range.to && range.from <= range.to;
  const data = useQuery({
    queryKey: ['licences', 'admin', 'auditor', range],
    enabled: ok,
    queryFn: async ({ signal }) => {
      const [invoices, credits, expenses] = await Promise.all([
        api.get<InvoiceDto[]>('/licences/admin/invoices', range, signal),
        api.get<CreditNoteDto[]>('/licences/admin/credit-notes', range, signal),
        api.get<BusinessExpenseDto[]>('/licences/admin/expenses', range, signal),
      ]);
      return { invoices, credits, expenses };
    },
  });
  const s = data.data ? accountsSummary(data.data.invoices, data.data.credits, data.data.expenses) : null;
  const excel = useMutation({
    mutationFn: () => downloadAuditorExcel(range, data.data!.invoices, data.data!.credits, data.data!.expenses, `auditor-registers-${range.from}-to-${range.to}.xlsx`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const zip = useMutation({
    mutationFn: () => downloadFile(`/licences/admin/reports/documents?from=${range.from}&to=${range.to}`, `auditor-documents-${range.from}-to-${range.to}.zip`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const [ledgersOpen, setLedgersOpen] = useState(false);
  const tally = () => {
    const { xml, vouchers } = tallyXml(data.data!.invoices, data.data!.credits, data.data!.expenses, loadLedgers());
    downloadText(xml, `tally-${range.from}-to-${range.to}.xml`);
    toast.success(t('Tally file with {{count}} vouchers downloaded', { count: vouchers }));
  };
  const row = (label: string, paise: number, strong = false) => (
    <div className={`flex justify-between gap-6 py-1 ${strong ? 'border-t font-semibold' : ''}`}>
      <span className={strong ? '' : 'text-muted-foreground'}>{label}</span>
      <span className="tabular-nums">{rupees(paise)}</span>
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('Period')} className="min-w-52">
          <Select value={preset} onValueChange={(v) => setPreset(v as Preset)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="this-month">{t('This month')}</SelectItem>
              <SelectItem value="last-month">{t('Last month')}</SelectItem>
              <SelectItem value="this-quarter">{t('This quarter')}</SelectItem>
              <SelectItem value="last-quarter">{t('Last quarter')}</SelectItem>
              <SelectItem value="this-fy">{t('This financial year')}</SelectItem>
              <SelectItem value="last-fy">{t('Last financial year')}</SelectItem>
              <SelectItem value="custom">{t('Custom dates')}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {preset === 'custom' ? (
          <>
            <Field label={t('From')} htmlFor="ar-from">
              <Input id="ar-from" type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
            </Field>
            <Field label={t('To')} htmlFor="ar-to">
              <Input id="ar-to" type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
            </Field>
          </>
        ) : (
          <p className="pb-2 text-sm text-muted-foreground">{t('{{from}} to {{to}}', { from: range.from, to: range.to })}</p>
        )}
        <Button disabled={!data.data || excel.isPending} onClick={() => excel.mutate()}>
          {excel.isPending ? <Spinner /> : <FileSpreadsheetIcon />}
          {t('Registers (Excel)')}
        </Button>
        <Button variant="outline" disabled={!ok || zip.isPending} onClick={() => zip.mutate()}>
          {zip.isPending ? <Spinner /> : <FileArchiveIcon />}
          {t('Documents (ZIP)')}
        </Button>
        <Button variant="outline" disabled={!data.data} onClick={tally}>
          <FileCodeIcon />
          {t('Tally (XML)')}
        </Button>
        <Button variant="ghost" onClick={() => setLedgersOpen(true)}>
          <Settings2Icon />
          {t('Tally ledgers')}
        </Button>
      </div>
      {data.isError && <FormError message={errorMessage(data.error)} />}
      {!ok ? (
        <p className="text-sm text-destructive">{t('Choose a From date on or before the To date.')}</p>
      ) : !s ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="p-4 text-sm">
            <h3 className="mb-2 font-semibold">{t('Profit (without GST)')}</h3>
            {row(t('Sales ({{count}} invoices)', { count: data.data!.invoices.filter((i) => i.status !== 'CANCELLED').length }), s.salesTaxable)}
            {row(t('Less: credit notes'), s.creditTaxable)}
            {row(t('Less: expenses ({{count}})', { count: data.data!.expenses.length }), s.expenseTaxable)}
            {row(t('Profit before tax'), s.profitBeforeTax, true)}
          </Card>
          <Card className="p-4 text-sm">
            <h3 className="mb-2 font-semibold">{t('GST')}</h3>
            {row(t('Output GST on sales'), s.outputGst)}
            {row(t('Less: GST on credit notes'), s.creditGst)}
            {row(t('Less: input GST on expenses'), s.inputGst)}
            {row(s.gstPayable >= 0 ? t('GST payable') : t('GST credit (carried forward)'), Math.abs(s.gstPayable), true)}
          </Card>
          <p className="text-xs text-muted-foreground md:col-span-2">
            {t('For the auditor: Registers (Excel) has the summary, sales register, credit notes and purchase register; Documents (ZIP) has every invoice and credit note PDF and the expense bills of the period. Input GST is as entered from the bills; the auditor checks it against GSTR-2B.')}
          </p>
          <p className="text-xs text-muted-foreground md:col-span-2">
            {t('Tally (XML): sales, receipts, credit notes, expense journals and payments of the period, with the ledgers they need. In TallyPrime: Import → Masters, then Import → Transactions, both with this file. Set the ledger names once under Tally ledgers.')}
          </p>
        </div>
      )}
      {ledgersOpen && <TallyLedgersDialog onClose={() => setLedgersOpen(false)} />}
    </div>
  );
}
