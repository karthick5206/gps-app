import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { OFFLINE_PAYMENT_MODES, PAYMENT_MODE_LABELS, type InvoiceDto, type OfflinePaymentMode, type RecurringInvoiceDto, type RecurringStatus } from '@veetracer/shared';
import { PauseIcon, PencilIcon, PlayIcon, PlusIcon, RepeatIcon, SquareIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FormError } from '@/components/form-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth-context';
import { api, errorMessage } from '@/lib/api';
import { formatDay, rupees } from '../shared';
import type { PoolRow } from './AdminPoolsTab';
import { GeneralInvoiceDialog } from './GeneralInvoiceDialog';

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/** Record the payment of a "payment due" general invoice. */
export function RecordPaymentDialog({ invoice, onClose, onSaved }: { invoice: InvoiceDto; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<OfflinePaymentMode>('BANK_TRANSFER');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const save = useMutation({
    mutationFn: () => api.post<InvoiceDto>(`/licences/admin/invoices/${invoice.id}/payment`, { paymentMode: mode, paymentReference: reference.trim(), paidOn }),
    onSuccess: () => {
      toast.success(t('Payment recorded for {{number}}', { number: invoice.number }));
      onSaved();
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Record payment')}</DialogTitle>
          <DialogDescription>{t('{{number}} · {{total}}', { number: invoice.number, total: rupees(invoice.totalPaise) })}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Field label={t('Paid by')}>
            <Select value={mode} onValueChange={(v) => setMode(v as OfflinePaymentMode)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OFFLINE_PAYMENT_MODES.map((m) => (
                  <SelectItem key={m} value={m}>
                    {t(PAYMENT_MODE_LABELS[m])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t('Paid on')} htmlFor="rp-date">
            <Input id="rp-date" type="date" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </Field>
          <Field label={t('Reference (UTR / cheque no.)')} htmlFor="rp-ref">
            <Input id="rp-ref" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
          {save.isError && <FormError message={errorMessage(save.error)} />}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button disabled={!paidOn || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner />}
            {t('Record payment')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Cancel a general invoice: the number stays used and the PDF shows CANCELLED. */
export function CancelInvoiceDialog({ invoice, onClose, onSaved }: { invoice: InvoiceDto; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => api.post<InvoiceDto>(`/licences/admin/invoices/${invoice.id}/cancel`, { reason: reason.trim() }),
    onSuccess: () => {
      toast.success(t('Invoice {{number}} cancelled', { number: invoice.number }));
      onSaved();
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Cancel invoice {{number}}?', { number: invoice.number })}</DialogTitle>
          <DialogDescription>{t('The number stays used (the next invoice continues the series). The PDF is marked CANCELLED and the GST summary counts it as zero. This can not be undone.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Field label={t('Reason')} htmlFor="ci-reason" required>
            <Textarea id="ci-reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {save.isError && <FormError message={errorMessage(save.error)} />}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Keep invoice')}
          </Button>
          <Button variant="destructive" disabled={reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner />}
            {t('Cancel invoice')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STATUS_BADGE: Record<RecurringStatus, 'success' | 'warning' | 'muted'> = { ACTIVE: 'success', PAUSED: 'warning', ENDED: 'muted' };

/** Monthly / yearly general invoices issued automatically. */
export function RecurringInvoicesSection({ pools }: { pools: PoolRow[] }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<RecurringInvoiceDto | null | undefined>(undefined);
  const q = useQuery({ queryKey: ['licences', 'admin', 'recurring'], queryFn: ({ signal }) => api.get<RecurringInvoiceDto[]>('/licences/admin/recurring-invoices', undefined, signal) });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['licences', 'admin'] });
  const status = useMutation({
    mutationFn: ({ id, s }: { id: string; s: RecurringStatus }) => api.post<RecurringInvoiceDto>(`/licences/admin/recurring-invoices/${id}/status`, { status: s }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canEdit = can('sa_licences', 'edit');
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className="mr-auto flex items-center gap-1.5 text-sm font-semibold">
          <RepeatIcon className="size-4" />
          {t('Recurring invoices')}
        </h3>
        {can('sa_licences', 'create') && (
          <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
            <PlusIcon />
            {t('New recurring invoice')}
          </Button>
        )}
      </div>
      {q.isError && <FormError message={errorMessage(q.error)} />}
      {q.isPending ? (
        <Skeleton className="h-16" />
      ) : q.data?.length ? (
        <Card className="overflow-hidden p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Schedule')}</TableHead>
                <TableHead>{t('Customer')}</TableHead>
                <TableHead>{t('Repeat')}</TableHead>
                <TableHead className="text-right">{t('Per invoice')}</TableHead>
                <TableHead>{t('Issued')}</TableHead>
                <TableHead>{t('Next')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">
                    {r.name}
                    {r.lastError && <div className="max-w-64 truncate text-xs font-normal text-destructive" title={r.lastError}>{r.lastError}</div>}
                  </TableCell>
                  <TableCell>{r.template.buyer.name}</TableCell>
                  <TableCell className="text-sm">
                    {r.frequency === 'MONTHLY' ? t('Monthly') : t('Yearly')}
                    <div className="text-xs text-muted-foreground">
                      {formatDay(`${r.startOn}T12:00:00+05:30`)} – {formatDay(`${r.endOn}T12:00:00+05:30`)}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{rupees(r.totalPaise)}</TableCell>
                  <TableCell className="text-sm">
                    {r.issuedCount}
                    {r.lastInvoiceNumber && <div className="text-xs text-muted-foreground">{t('Last {{number}}', { number: r.lastInvoiceNumber })}</div>}
                  </TableCell>
                  <TableCell className="text-sm">{r.nextOn ? formatDay(`${r.nextOn}T12:00:00+05:30`) : '—'}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS_BADGE[r.status]}>{r.status === 'ACTIVE' ? t('Active') : r.status === 'PAUSED' ? t('Paused') : t('Ended')}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {canEdit && r.status !== 'ENDED' && (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                          <PencilIcon />
                          {t('Edit')}
                        </Button>
                        {r.status === 'ACTIVE' ? (
                          <Button size="sm" variant="ghost" disabled={status.isPending} onClick={() => status.mutate({ id: r.id, s: 'PAUSED' })}>
                            <PauseIcon />
                            {t('Pause')}
                          </Button>
                        ) : (
                          <Button size="sm" variant="ghost" disabled={status.isPending} onClick={() => status.mutate({ id: r.id, s: 'ACTIVE' })}>
                            <PlayIcon />
                            {t('Resume')}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={status.isPending}
                          onClick={() => window.confirm(t('End "{{name}}"? No more invoices will be issued from it.', { name: r.name })) && status.mutate({ id: r.id, s: 'ENDED' })}
                        >
                          <SquareIcon />
                          {t('End')}
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      ) : (
        <p className="text-sm text-muted-foreground">{t('No recurring invoices yet. A schedule issues the same invoice every month or year, as "payment due".')}</p>
      )}
      {editing !== undefined && <GeneralInvoiceDialog mode={{ kind: 'schedule', schedule: editing }} pools={pools} onClose={() => setEditing(undefined)} onSaved={refresh} />}
    </div>
  );
}
