import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_REQUEST_POLICY,
  formatMinutes,
  requestDaysLabel,
  type AttendanceRequestDto,
  type AttendanceRequestKind,
  type AttendanceRequestPolicy,
  type AttendanceRequestStatus,
  type LeaveHalf,
  type LeaveTypeDto,
  type PersonLeaveBalancesDto,
} from '@veetracer/shared';
import { CalendarClockIcon, CheckIcon, PlusIcon, SlidersHorizontalIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { named, useEntityOptions } from '@/features/masters/use-options';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';

const ALL = '__all__';
const STATUS: Record<AttendanceRequestStatus, { label: string; cls: string }> = {
  PENDING: { label: 'Waiting', cls: 'bg-warning-soft text-warning-fg' },
  APPROVED: { label: 'Approved', cls: 'bg-success-soft text-success-fg' },
  REJECTED: { label: 'Not approved', cls: 'bg-destructive-soft text-destructive-fg' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-muted text-muted-foreground' },
};
const KIND: Record<AttendanceRequestKind, string> = { LEAVE: 'Leave', WFH: 'Work from home', PERMISSION: 'Permission' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
const daysText = (n: number) => (n === 1 ? '1 day' : `${n} days`);

/** "Casual leave · 23–24 Dec (2 days)", "Permission · 23 Dec 10:00–12:00", "Leave · 23 Dec (first half)". */
function whatAndWhen(r: AttendanceRequestDto, t: (s: string) => string): { what: string; when: string } {
  const what = r.kind === 'LEAVE' ? (r.leaveTypeName ?? t('Leave')) : t(KIND[r.kind]);
  const days = requestDaysLabel(r.fromDay, r.toDay);
  if (r.kind === 'PERMISSION' && r.fromMin !== null && r.toMin !== null) return { what, when: `${days} ${formatMinutes(r.fromMin)}–${formatMinutes(r.toMin)}` };
  if (r.half) return { what, when: `${days} (${t(r.half === 'FIRST' ? 'first half' : 'second half')})` };
  return { what, when: `${days} (${t(daysText(r.days))})` };
}

function StatusChip({ s }: { s: AttendanceRequestStatus }) {
  const { t } = useTranslation();
  return <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', STATUS[s].cls)}>{t(STATUS[s].label)}</span>;
}

/** Approve / reject (with an optional note), or cancel an approved request. */
function DecisionDialog({ r, mode, onClose }: { r: AttendanceRequestDto; mode: 'approve' | 'reject' | 'cancel'; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: () => (mode === 'cancel' ? api.put<AttendanceRequestDto>(`/attendance/requests/${r.id}/cancel`, { note }) : api.put<AttendanceRequestDto>(`/attendance/requests/${r.id}/decision`, { approve: mode === 'approve', note })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['attendance-requests'] });
      void qc.invalidateQueries({ queryKey: ['attendance-balances'] });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['attendance-sheet'] });
      toast.success(t(mode === 'approve' ? 'Approved' : mode === 'reject' ? 'Not approved' : 'Cancelled'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const { what, when } = whatAndWhen(r, t);
  const title = mode === 'approve' ? 'Approve request' : mode === 'reject' ? 'Do not approve' : 'Cancel this request';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t(title)}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <p className="text-sm">
            <span className="font-medium">{r.name}</span> · {what} · {when}
          </p>
          {r.reason && <p className="text-sm text-muted-foreground">{t('Reason')}: {r.reason}</p>}
          <Field label={t(mode === 'approve' ? 'Note (optional)' : 'Reason for the employee (optional)')} htmlFor="req-note" hint={t('Shown to the employee in the Tracker app.')}>
            <Textarea id="req-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {mode === 'cancel' && r.status === 'APPROVED' && <p className="text-xs text-muted-foreground">{t('The days count again as normal working days; leave taken off the balance comes back.')}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Close')}
          </Button>
          <Button variant={mode === 'approve' ? 'default' : 'destructive'} onClick={() => m.mutate()} disabled={m.isPending}>
            {m.isPending && <Spinner />} {t(mode === 'approve' ? 'Approve' : mode === 'reject' ? 'Do not approve' : 'Cancel request')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The admin enters leave / work from home / permission for someone: approved at once. */
function NewRequestDialog({ policy, onClose }: { policy: AttendanceRequestPolicy; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const staff = useEntityOptions<{ id: string; name: string }>('/objects', named, { params: { type: 'PERSON' } });
  const types = policy.leaveTypes.filter((x) => x.active);
  const [objectId, setObjectId] = useState('');
  const [kind, setKind] = useState<AttendanceRequestKind>('LEAVE');
  const [leaveTypeId, setLeaveTypeId] = useState(types[0]?.id ?? '');
  const [fromDay, setFrom] = useState(today());
  const [toDay, setTo] = useState(today());
  const [half, setHalf] = useState<LeaveHalf | 'NONE'>('NONE');
  const [fromTime, setFromTime] = useState('09:30');
  const [toTime, setToTime] = useState('11:30');
  const [reason, setReason] = useState('');
  const type = types.find((x) => x.id === leaveTypeId);
  const m = useMutation({
    mutationFn: () =>
      api.post<AttendanceRequestDto>('/attendance/requests', {
        objectId,
        kind,
        leaveTypeId: kind === 'LEAVE' ? leaveTypeId : null,
        fromDay,
        toDay: kind === 'PERMISSION' ? fromDay : toDay,
        half: kind === 'LEAVE' && half !== 'NONE' ? half : null,
        fromMin: kind === 'PERMISSION' ? toMin(fromTime) : null,
        toMin: kind === 'PERMISSION' ? toMin(toTime) : null,
        reason,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['attendance-requests'] });
      void qc.invalidateQueries({ queryKey: ['attendance-balances'] });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['attendance-sheet'] });
      toast.success(t('Saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const kinds = (['LEAVE', 'WFH', 'PERMISSION'] as const).filter((k) => (k === 'LEAVE' ? policy.leaveOn : k === 'WFH' ? policy.wfhOn : policy.permissionOn));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Add leave, work from home or permission')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Field label={t('Staff')} htmlFor="nr-staff">
            <Select value={objectId} onValueChange={setObjectId}>
              <SelectTrigger id="nr-staff">
                <SelectValue placeholder={t('Choose a person')} />
              </SelectTrigger>
              <SelectContent>
                {staff.options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="flex flex-wrap gap-1.5">
            {kinds.map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cn('h-8 rounded-full border px-3 text-xs font-medium', kind === k ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
                {t(KIND[k])}
              </button>
            ))}
          </div>
          {kind === 'LEAVE' && (
            <Field label={t('Leave type')} htmlFor="nr-type">
              <Select value={leaveTypeId} onValueChange={setLeaveTypeId}>
                <SelectTrigger id="nr-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {types.map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      {x.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <div className="flex flex-wrap gap-3">
            <Field label={t(kind === 'PERMISSION' ? 'Date' : 'From')} htmlFor="nr-from">
              <Input id="nr-from" type="date" className="w-44" value={fromDay} onChange={(e) => (setFrom(e.target.value), toDay < e.target.value && setTo(e.target.value))} />
            </Field>
            {kind !== 'PERMISSION' && (
              <Field label={t('To')} htmlFor="nr-to">
                <Input id="nr-to" type="date" className="w-44" value={toDay} min={fromDay} onChange={(e) => setTo(e.target.value)} />
              </Field>
            )}
          </div>
          {kind === 'LEAVE' && type?.halfDayAllowed && fromDay === toDay && (
            <Field label={t('Half day')} htmlFor="nr-half">
              <Select value={half} onValueChange={(v) => setHalf(v as LeaveHalf | 'NONE')}>
                <SelectTrigger id="nr-half" className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">{t('Whole day')}</SelectItem>
                  <SelectItem value="FIRST">{t('First half')}</SelectItem>
                  <SelectItem value="SECOND">{t('Second half')}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}
          {kind === 'PERMISSION' && (
            <div className="flex flex-wrap gap-3">
              <Field label={t('From')} htmlFor="nr-t1">
                <Input id="nr-t1" type="time" className="w-32" value={fromTime} onChange={(e) => setFromTime(e.target.value)} />
              </Field>
              <Field label={t('To')} htmlFor="nr-t2">
                <Input id="nr-t2" type="time" className="w-32" value={toTime} onChange={(e) => setToTime(e.target.value)} />
              </Field>
            </div>
          )}
          <Field label={t('Reason (optional)')} htmlFor="nr-reason">
            <Textarea id="nr-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <p className="text-xs text-muted-foreground">{t('Entered by an admin, it is approved at once and the employee gets a notification.')}</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Close')}
          </Button>
          <Button onClick={() => m.mutate()} disabled={!objectId || m.isPending || (kind === 'LEAVE' && !leaveTypeId)}>
            {m.isPending && <Spinner />} {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Add or take off leave days for one person this leave year (opening balance, compensatory off earned…). */
function AdjustDialog({ person, policy, onClose }: { person: PersonLeaveBalancesDto; policy: AttendanceRequestPolicy; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const types = policy.leaveTypes.filter((x) => x.daysPerYear !== null);
  const [leaveTypeId, setLeaveTypeId] = useState(types[0]?.id ?? '');
  const [days, setDays] = useState('1');
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: () => api.post<PersonLeaveBalancesDto>('/attendance/leave-adjustments', { objectId: person.objectId, leaveTypeId, days: Number(days), note }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['attendance-balances'] });
      toast.success(t('Saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t('Change leave balance')} · {person.name}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Field label={t('Leave type')} htmlFor="adj-type">
            <Select value={leaveTypeId} onValueChange={setLeaveTypeId}>
              <SelectTrigger id="adj-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((x) => (
                  <SelectItem key={x.id} value={x.id}>
                    {x.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t('Days to add')} htmlFor="adj-days" hint={t('Use a minus to take days off, e.g. -2. Half days allowed (0.5).')}>
            <Input id="adj-days" type="number" step={0.5} min={-366} max={366} className="w-32" value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
          <Field label={t('Note')} htmlFor="adj-note" hint={t('E.g. opening balance, compensatory off for Sunday 21 Dec, carried forward.')}>
            <Textarea id="adj-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <p className="text-xs text-muted-foreground">
            {t('Leave year')} {person.year.label} ({person.year.from} – {person.year.to})
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Close')}
          </Button>
          <Button onClick={() => m.mutate()} disabled={!leaveTypeId || !Number(days) || m.isPending}>
            {m.isPending && <Spinner />} {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Balances({ policy, canEdit }: { policy: AttendanceRequestPolicy; canEdit: boolean }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['attendance-balances'], queryFn: ({ signal }) => api.get<PersonLeaveBalancesDto[]>('/attendance/leave-balances', undefined, signal) });
  const [adjust, setAdjust] = useState<PersonLeaveBalancesDto | null>(null);
  const types = policy.leaveTypes.filter((x) => x.active);
  const year = q.data?.[0]?.year;
  return (
    <Card className="space-y-2 p-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-4">
        <h3 className="font-medium">{t('Leave balance')}</h3>
        {year && (
          <span className="text-xs text-muted-foreground">
            {t('Leave year')} {year.label} · {t('days left of the year’s days')}
          </span>
        )}
      </div>
      <div className="max-h-[50vh] overflow-auto">
        {q.isPending ? (
          <Skeleton className="m-4 h-32" />
        ) : !q.data?.length ? (
          <EmptyState icon={CalendarClockIcon} title={t('No staff to show')} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Staff')}</TableHead>
                {types.map((x) => (
                  <TableHead key={x.id} className="text-center" title={x.name}>
                    {x.code}
                  </TableHead>
                ))}
                {canEdit && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((p) => (
                <TableRow key={p.objectId}>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  {types.map((x) => {
                    const b = p.balances.find((y) => y.leaveTypeId === x.id);
                    const total = b && b.perYear !== null ? b.perYear + b.adjusted : null;
                    return (
                      <TableCell key={x.id} className="text-center tabular-nums" title={b ? `${t('Used')} ${b.used}${b.pending ? ` · ${t('waiting')} ${b.pending}` : ''}` : undefined}>
                        {!b ? '—' : b.left === null ? <span className="text-muted-foreground">{b.used ? `${b.used} ${t('used')}` : '—'}</span> : <span className={cn(b.left <= 0 && 'text-destructive')}>{`${b.left} / ${total}`}</span>}
                        {b?.pending ? <span className="ml-1 text-xs text-warning-fg">(+{b.pending})</span> : null}
                      </TableCell>
                    );
                  })}
                  {canEdit && (
                    <TableCell className="text-right">
                      <Button size="sm" variant="ghost" onClick={() => setAdjust(p)}>
                        <SlidersHorizontalIcon /> {t('Change')}
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      <p className="px-4 pb-4 text-xs text-muted-foreground">{t('Left / total days this leave year. (+n) = waiting for approval. Loss of pay has no limit and shows the days used.')}</p>
      {adjust && <AdjustDialog person={adjust} policy={policy} onClose={() => setAdjust(null)} />}
    </Card>
  );
}

/** Requests from staff: waiting ones first to approve or reject; leave balance per person below. */
export function RequestsTab({ canEdit, policy }: { canEdit: boolean; policy: AttendanceRequestPolicy | undefined }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<AttendanceRequestStatus | typeof ALL>('PENDING');
  const [kind, setKind] = useState<AttendanceRequestKind | typeof ALL>(ALL);
  const [decision, setDecision] = useState<{ r: AttendanceRequestDto; mode: 'approve' | 'reject' | 'cancel' } | null>(null);
  const [adding, setAdding] = useState(false);
  const p = policy ?? DEFAULT_REQUEST_POLICY;
  const q = useQuery({
    queryKey: ['attendance-requests', status, kind],
    queryFn: ({ signal }) => api.get<AttendanceRequestDto[]>('/attendance/requests', { status: status === ALL ? undefined : status, kind: kind === ALL ? undefined : kind }, signal),
    refetchInterval: 60_000,
  });
  const rows = useMemo(() => q.data ?? [], [q.data]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={(v) => setStatus(v as AttendanceRequestStatus | typeof ALL)}>
          <SelectTrigger className="w-44" aria-label={t('Status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="PENDING">{t('Waiting for approval')}</SelectItem>
            <SelectItem value="APPROVED">{t('Approved')}</SelectItem>
            <SelectItem value="REJECTED">{t('Not approved')}</SelectItem>
            <SelectItem value="CANCELLED">{t('Cancelled')}</SelectItem>
            <SelectItem value={ALL}>{t('All')}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={kind} onValueChange={(v) => setKind(v as AttendanceRequestKind | typeof ALL)}>
          <SelectTrigger className="w-44" aria-label={t('Type')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('All types')}</SelectItem>
            {(['LEAVE', 'WFH', 'PERMISSION'] as const).map((k) => (
              <SelectItem key={k} value={k}>
                {t(KIND[k])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canEdit && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <PlusIcon /> {t('Add for staff')}
          </Button>
        )}
      </div>
      <Card className="overflow-x-auto p-0">
        {q.isPending ? (
          <Skeleton className="m-4 h-40" />
        ) : !rows.length ? (
          <EmptyState icon={CalendarClockIcon} title={t(status === 'PENDING' ? 'Nothing waiting for approval' : 'No requests')} description={t('Staff ask for leave, work from home or permission in the Tracker app (Attendance tab).')} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Staff')}</TableHead>
                <TableHead>{t('Request')}</TableHead>
                <TableHead>{t('When')}</TableHead>
                <TableHead>{t('Reason')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const { what, when } = whatAndWhen(r, t);
                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.name}</TableCell>
                    <TableCell>{what}</TableCell>
                    <TableCell className="whitespace-nowrap">{when}</TableCell>
                    <TableCell className="max-w-64 text-sm text-muted-foreground">{r.reason ?? '—'}</TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-0.5">
                        <StatusChip s={r.status} />
                        {r.byAdmin && <span className="text-xs text-muted-foreground">{t('Added by admin')}</span>}
                        {r.decidedBy && r.status !== 'PENDING' && !r.byAdmin && <span className="text-xs text-muted-foreground">{r.decidedBy}</span>}
                        {r.decisionNote && <span className="text-xs text-muted-foreground">{r.decisionNote}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {canEdit && r.status === 'PENDING' && (
                        <span className="inline-flex gap-1.5">
                          <Button size="sm" onClick={() => setDecision({ r, mode: 'approve' })}>
                            <CheckIcon /> {t('Approve')}
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setDecision({ r, mode: 'reject' })}>
                            <XIcon /> {t('Reject')}
                          </Button>
                        </span>
                      )}
                      {canEdit && r.status === 'APPROVED' && (
                        <Button size="sm" variant="ghost" onClick={() => setDecision({ r, mode: 'cancel' })}>
                          <Trash2Icon /> {t('Cancel')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
      {p.leaveOn && <Balances policy={p} canEdit={canEdit} />}
      {decision && <DecisionDialog r={decision.r} mode={decision.mode} onClose={() => setDecision(null)} />}
      {adding && <NewRequestDialog policy={p} onClose={() => setAdding(false)} />}
    </div>
  );
}

function LeaveTypeRow({ v, disabled, onChange, onRemove }: { v: LeaveTypeDto; disabled: boolean; onChange: (p: Partial<LeaveTypeDto>) => void; onRemove: () => void }) {
  const { t } = useTranslation();
  const unlimited = v.daysPerYear === null;
  return (
    <TableRow className={cn(!v.active && 'opacity-60')}>
      <TableCell>
        <Input value={v.name} maxLength={40} onChange={(e) => onChange({ name: e.target.value })} disabled={disabled} aria-label={t('Name')} className="min-w-40" />
      </TableCell>
      <TableCell>
        <Input value={v.code} maxLength={8} onChange={(e) => onChange({ code: e.target.value.toUpperCase() })} disabled={disabled} aria-label={t('Code')} className="w-20" />
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          {!unlimited && <Input type="number" min={0} max={366} step={0.5} value={v.daysPerYear ?? 0} onChange={(e) => onChange({ daysPerYear: Math.max(0, Math.min(366, Math.round((Number(e.target.value) || 0) * 2) / 2)) })} disabled={disabled} aria-label={t('Days a year')} className="w-20" />}
          <label className="flex items-center gap-1.5 text-xs whitespace-nowrap">
            <Switch checked={unlimited} onCheckedChange={(on) => onChange({ daysPerYear: on ? null : 12 })} disabled={disabled} aria-label={t('No limit')} />
            {t('No limit')}
          </label>
        </div>
      </TableCell>
      <TableCell className="text-center">
        <Switch checked={v.paid} onCheckedChange={(paid) => onChange({ paid })} disabled={disabled} aria-label={t('Paid')} />
      </TableCell>
      <TableCell className="text-center">
        <Switch checked={v.halfDayAllowed} onCheckedChange={(halfDayAllowed) => onChange({ halfDayAllowed })} disabled={disabled} aria-label={t('Half day allowed')} />
      </TableCell>
      <TableCell className="text-center">
        <Switch checked={v.active} onCheckedChange={(active) => onChange({ active })} disabled={disabled} aria-label={t('On')} />
      </TableCell>
      <TableCell>
        {!disabled && (
          <Button size="icon" variant="ghost" onClick={onRemove} aria-label={t('Remove')} title={t('Remove. To keep past leave of this type readable, switch it off instead.')}>
            <Trash2Icon />
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Settings → Requests from staff: what staff may ask for, the leave types with their yearly days, and the limits. */
export function RequestPolicySettings({ value, onChange, disabled }: { value: AttendanceRequestPolicy | undefined; onChange: (v: AttendanceRequestPolicy) => void; disabled: boolean }) {
  const { t } = useTranslation();
  const p = value ?? DEFAULT_REQUEST_POLICY;
  const set = (x: Partial<AttendanceRequestPolicy>) => onChange({ ...p, ...x });
  const setType = (id: string, x: Partial<LeaveTypeDto>) => set({ leaveTypes: p.leaveTypes.map((y) => (y.id === id ? { ...y, ...x } : y)) });
  const addType = () => set({ leaveTypes: [...p.leaveTypes, { id: crypto.randomUUID().slice(0, 8), code: '', name: '', daysPerYear: 0, paid: true, halfDayAllowed: true, active: true }] });
  const toggle = (title: string, hint: string, on: boolean, change: (v: boolean) => void) => (
    <label className="flex items-center justify-between gap-3">
      <span>
        <span className="block font-medium">{t(title)}</span>
        <span className="block text-xs text-muted-foreground">{t(hint)}</span>
      </span>
      <Switch checked={on} onCheckedChange={change} disabled={disabled} aria-label={t(title)} />
    </label>
  );
  return (
    <div className="space-y-4 border-t pt-4">
      <div>
        <h3 className="font-medium">{t('Requests from staff')}</h3>
        <p className="text-xs text-muted-foreground">{t('Staff ask in the Tracker app (Attendance tab). You approve or reject them in the Requests tab; you get a “Staff request” alert for each. Only approved requests change attendance.')}</p>
      </div>

      {toggle('Leave', 'Whole days or half days, from the leave types below. Approved leave is not counted as absent.', p.leaveOn, (leaveOn) => set({ leaveOn }))}
      {p.leaveOn && (
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Leave type')}</TableHead>
                  <TableHead>{t('Code')}</TableHead>
                  <TableHead>{t('Days a year')}</TableHead>
                  <TableHead className="text-center">{t('Paid')}</TableHead>
                  <TableHead className="text-center">{t('Half day')}</TableHead>
                  <TableHead className="text-center">{t('On')}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {p.leaveTypes.map((x) => (
                  <LeaveTypeRow key={x.id} v={x} disabled={disabled} onChange={(y) => setType(x.id, y)} onRemove={() => set({ leaveTypes: p.leaveTypes.filter((y) => y.id !== x.id) })} />
                ))}
              </TableBody>
            </Table>
          </div>
          {!disabled && (
            <Button variant="outline" size="sm" onClick={addType}>
              <PlusIcon /> {t('Add leave type')}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">{t('Days a year apply to everyone; change one person’s days (opening balance, compensatory off earned, carried forward) in Requests → Leave balance. Leave counts working days only.')}</p>
          <Field label={t('Leave year starts in')} htmlFor="req-year">
            <Select value={String(p.leaveYearStartMonth)} onValueChange={(v) => set({ leaveYearStartMonth: Number(v) })} disabled={disabled}>
              <SelectTrigger id="req-year" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONTHS.map((m, i) => (
                  <SelectItem key={m} value={String(i + 1)}>
                    {t(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      )}

      {toggle('Work from home', 'Approved days count from a check-in selfie taken at home and the phone’s tracking during the shift. No overtime on these days.', p.wfhOn, (wfhOn) => set({ wfhOn }))}
      {p.wfhOn && (
        <Field label={t('Work from home days a month (per person)')} htmlFor="req-wfh" hint={t('0 = no limit')} className="w-72">
          <Input id="req-wfh" type="number" min={0} max={31} className="w-24" value={p.wfhMaxPerMonth} onChange={(e) => set({ wfhMaxPerMonth: Math.max(0, Math.min(31, Math.round(Number(e.target.value) || 0))) })} disabled={disabled} />
        </Field>
      )}

      {toggle('Permission', 'A few hours on one day: coming late, leaving early or going out in between. Approved permission is not counted as late, early leave or time unexplained.', p.permissionOn, (permissionOn) => set({ permissionOn }))}
      {p.permissionOn && (
        <div className="flex flex-wrap gap-3">
          <Field label={t('Times a month')} htmlFor="req-pm" className="w-40">
            <Input id="req-pm" type="number" min={0} max={31} className="w-24" value={p.permissionMaxPerMonth} onChange={(e) => set({ permissionMaxPerMonth: Math.max(0, Math.min(31, Math.round(Number(e.target.value) || 0))) })} disabled={disabled} />
          </Field>
          <Field label={t('Longest (minutes)')} htmlFor="req-pmin" className="w-40">
            <Input id="req-pmin" type="number" min={15} max={480} step={15} className="w-24" value={p.permissionMaxMin} onChange={(e) => set({ permissionMaxMin: Math.max(15, Math.min(480, Math.round(Number(e.target.value) || 15))) })} disabled={disabled} />
          </Field>
        </div>
      )}

      {(p.leaveOn || p.permissionOn) && (
        <Field label={t('Requests for past days (days back)')} htmlFor="req-back" hint={t('E.g. sick leave or a permission asked after the day. 0 = from today on. Work from home is always asked in advance.')} className="max-w-md">
          <Input id="req-back" type="number" min={0} max={31} className="w-24" value={p.backDays} onChange={(e) => set({ backDays: Math.max(0, Math.min(31, Math.round(Number(e.target.value) || 0))) })} disabled={disabled} />
        </Field>
      )}
    </div>
  );
}
