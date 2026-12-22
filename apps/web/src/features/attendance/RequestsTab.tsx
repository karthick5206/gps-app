import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addDays,
  ATTENDANCE_REQUEST_KINDS,
  DEFAULT_REQUEST_POLICY,
  REQUEST_KIND_LABELS,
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
import { Checkbox } from '@/components/ui/checkbox';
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

const STATUS: Record<AttendanceRequestStatus, { label: string; cls: string }> = {
  PENDING: { label: 'Waiting', cls: 'bg-warning-soft text-warning-fg' },
  APPROVED: { label: 'Approved', cls: 'bg-success-soft text-success-fg' },
  REJECTED: { label: 'Not approved', cls: 'bg-destructive-soft text-destructive-fg' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-muted text-muted-foreground' },
};
/** Request kinds that are a time range on one day (the others are whole days). */
const TIMED: AttendanceRequestKind[] = ['PERMISSION', 'ON_DUTY', 'CORRECTION'];
/** Whether the company lets staff ask for this kind. */
const kindOn = (k: AttendanceRequestKind, p: AttendanceRequestPolicy) =>
  k === 'LEAVE' ? p.leaveOn : k === 'WFH' ? p.wfhOn : k === 'PERMISSION' ? p.permissionOn : k === 'ON_DUTY' ? p.onDutyOn !== false : k === 'TOUR' ? p.tourOn !== false : p.correctionOn !== false;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
const daysText = (n: number) => (n === 1 ? '1 day' : `${n} days`);

/** "Casual leave · 23–24 Dec (2 days)", "Permission · 23 Dec 10:00–12:00", "Leave · 23 Dec (first half)". */
function whatAndWhen(r: AttendanceRequestDto, t: (s: string) => string): { what: string; when: string } {
  const what = r.kind === 'LEAVE' ? (r.leaveTypeName ?? t('Leave')) : t(REQUEST_KIND_LABELS[r.kind]);
  const days = requestDaysLabel(r.fromDay, r.toDay);
  if (r.kind === 'CORRECTION' && r.fromMin !== null && r.toMin !== null) return { what, when: `${days} · ${t('in')} ${formatMinutes(r.fromMin)} · ${t('out')} ${formatMinutes(r.toMin)}` };
  if (TIMED.includes(r.kind) && r.fromMin !== null && r.toMin !== null) return { what, when: `${days} ${formatMinutes(r.fromMin)}–${formatMinutes(r.toMin)}` };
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
  const timed = TIMED.includes(kind);
  const m = useMutation({
    mutationFn: () =>
      api.post<AttendanceRequestDto>('/attendance/requests', {
        objectId,
        kind,
        leaveTypeId: kind === 'LEAVE' ? leaveTypeId : null,
        fromDay,
        toDay: timed ? fromDay : toDay,
        half: kind === 'LEAVE' && half !== 'NONE' ? half : null,
        fromMin: timed ? toMin(fromTime) : null,
        toMin: timed ? toMin(toTime) : null,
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
  const kinds = ATTENDANCE_REQUEST_KINDS.filter((k) => kindOn(k, policy));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Add a request for staff')}</DialogTitle>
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
                {t(REQUEST_KIND_LABELS[k])}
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
            <Field label={t(timed ? 'Date' : 'From')} htmlFor="nr-from">
              <Input id="nr-from" type="date" className="w-44" value={fromDay} onChange={(e) => (setFrom(e.target.value), toDay < e.target.value && setTo(e.target.value))} />
            </Field>
            {!timed && (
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
          {timed && (
            <div className="flex flex-wrap gap-3">
              <Field label={t(kind === 'CORRECTION' ? 'Came in' : 'From')} htmlFor="nr-t1">
                <Input id="nr-t1" type="time" className="w-32" value={fromTime} onChange={(e) => setFromTime(e.target.value)} />
              </Field>
              <Field label={t(kind === 'CORRECTION' ? 'Left' : 'To')} htmlFor="nr-t2">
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

type Tone = 'ok' | 'warn' | 'bad' | 'info';
const TONE: Record<Tone, string> = {
  ok: 'bg-success-soft text-success-fg',
  warn: 'bg-warning-soft text-warning-fg',
  bad: 'bg-destructive-soft text-destructive-fg',
  info: 'bg-muted text-muted-foreground',
};
const KIND_TAG: Record<AttendanceRequestKind, string> = {
  LEAVE: 'bg-info-soft text-info-fg',
  WFH: 'bg-primary/10 text-primary',
  PERMISSION: 'bg-warning-soft text-warning-fg',
  ON_DUTY: 'bg-success-soft text-success-fg',
  TOUR: 'bg-success-soft text-success-fg',
  CORRECTION: 'bg-neutral-soft text-neutral-fg',
};
type Filter = 'PENDING' | 'DECIDED' | AttendanceRequestKind;
const OPEN_STATUSES: AttendanceRequestStatus[] = ['PENDING', 'APPROVED'];
/** Kinds that take the person away for the day (for "who is off"). */
const AWAY: AttendanceRequestKind[] = ['LEAVE', 'TOUR', 'WFH'];
const covers = (r: AttendanceRequestDto, day: string) => r.fromDay <= day && r.toDay >= day;
const overlaps = (a: AttendanceRequestDto, b: AttendanceRequestDto) => a.fromDay <= b.toDay && b.fromDay <= a.toDay;
const ageText = (iso: string, t: (s: string, o?: Record<string, unknown>) => string) => {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days <= 0 ? t('today') : days === 1 ? t('yesterday') : t('{{n}} days ago', { n: days });
};
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

interface Check {
  /** The figure that matters for this kind, e.g. "6 of 12 left after this". */
  figure: { label: string; value: string } | null;
  tags: { text: string; tone: Tone }[];
  /** Breaks a limit: approve only on purpose ("Approve anyway"). */
  over: boolean;
}

/** What the admin should know before deciding, worked out from the other requests and the leave balances. */
function checkOf(r: AttendanceRequestDto, all: AttendanceRequestDto[], balances: Map<string, PersonLeaveBalancesDto>, p: AttendanceRequestPolicy, t: (s: string, o?: Record<string, unknown>) => string, todayDay: string): Check {
  const tags: Check['tags'] = [];
  let figure: Check['figure'] = null;
  let over = false;
  const mine = all.filter((o) => o.id !== r.id && o.objectId === r.objectId && OPEN_STATUSES.includes(o.status));
  const month = r.fromDay.slice(0, 7);
  const sameMonth = (k: AttendanceRequestKind) => mine.filter((o) => o.kind === k && o.fromDay.slice(0, 7) === month);
  if (r.kind === 'LEAVE') {
    const b = balances.get(r.objectId)?.balances.find((x) => x.leaveTypeId === r.leaveTypeId);
    if (!b || b.left === null) tags.push({ text: t('No yearly limit'), tone: 'info' });
    else {
      const total = (b.perYear ?? 0) + b.adjusted;
      const after = r.status === 'PENDING' ? b.left - b.pending : b.left;
      figure = { label: t('{{name}} left after this', { name: r.leaveTypeName ?? t('Leave') }), value: t('{{n}} of {{total}}', { n: after, total }) };
      if (after < 0) {
        over = true;
        tags.push({ text: t('Not enough leave left'), tone: 'bad' });
      } else tags.push({ text: t('Enough leave left'), tone: 'ok' });
    }
  } else if (r.kind === 'WFH') {
    const used = sameMonth('WFH').reduce((n, o) => n + o.days, 0) + r.days;
    const max = p.wfhMaxPerMonth;
    figure = { label: t('Work from home this month'), value: max ? t('{{n}} of {{max}} days', { n: used, max }) : t('{{n}} days (no limit)', { n: used }) };
    if (max && used > max) {
      over = true;
      tags.push({ text: t('Over the monthly limit'), tone: 'bad' });
    } else tags.push({ text: t('Within the monthly limit'), tone: 'ok' });
    tags.push({ text: t('Proof on the day: tracking + start selfie'), tone: 'info' });
  } else if (r.kind === 'PERMISSION' || r.kind === 'CORRECTION') {
    const count = sameMonth(r.kind).length + 1;
    const max = r.kind === 'PERMISSION' ? p.permissionMaxPerMonth : (p.correctionMaxPerMonth ?? 3);
    figure = { label: t(r.kind === 'PERMISSION' ? 'Permissions this month' : 'Corrections this month'), value: t('{{n}} of {{max}}', { n: count, max }) };
    if (count > max) {
      over = true;
      tags.push({ text: t('Over the monthly limit'), tone: 'bad' });
    } else tags.push({ text: t('Within the monthly limit'), tone: 'ok' });
  } else if (r.kind === 'ON_DUTY' && r.fromMin !== null && r.toMin !== null) {
    figure = { label: t('Counted as worked'), value: formatMinutes(r.toMin - r.fromMin) };
  } else if (r.kind === 'TOUR') {
    figure = { label: t('Counted as present'), value: t(daysText(r.days)) };
  }
  if (r.toDay < todayDay || (r.fromDay < todayDay && r.kind !== 'TOUR')) tags.push({ text: t('For a past day'), tone: 'info' });
  if (r.kind === 'LEAVE' || r.kind === 'TOUR' || r.kind === 'WFH') {
    const others = new Set(all.filter((o) => o.objectId !== r.objectId && OPEN_STATUSES.includes(o.status) && (o.kind === 'LEAVE' || o.kind === 'TOUR') && !o.half && overlaps(o, r)).map((o) => o.objectId));
    if (others.size) tags.push({ text: t(others.size === 1 ? '1 other person off on these days' : '{{n}} others off on these days', { n: others.size }), tone: 'warn' });
  }
  if (mine.some((o) => o.kind !== r.kind && overlaps(o, r) && o.status === 'APPROVED' && r.kind !== 'PERMISSION' && r.kind !== 'ON_DUTY')) tags.push({ text: t('Has another approved request on these days'), tone: 'warn' });
  return { figure, tags, over };
}

function Tile({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: Tone }) {
  return (
    <Card className="gap-1 p-4">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className={cn('text-2xl font-bold tabular-nums', tone === 'warn' && 'text-warning-fg')}>{value}</div>
      {hint && <div className="truncate text-xs text-muted-foreground">{hint}</div>}
    </Card>
  );
}

function RequestCard({
  r,
  check,
  canEdit,
  selected,
  focused,
  onSelect,
  onFocus,
  onReject,
  onCancel,
}: {
  r: AttendanceRequestDto;
  check: Check;
  canEdit: boolean;
  selected: boolean;
  focused: boolean;
  onSelect: (on: boolean) => void;
  onFocus: () => void;
  onReject: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const { what, when } = whatAndWhen(r, t);
  const approve = useMutation({
    mutationFn: () => api.put<AttendanceRequestDto>(`/attendance/requests/${r.id}/decision`, { approve: true, note }),
    onSuccess: () => {
      invalidateAll(qc);
      toast.success(t('Approved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const pending = r.status === 'PENDING';
  return (
    <Card className={cn('gap-3 p-4', focused && 'ring-2 ring-primary')} onClick={onFocus}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {canEdit && pending && <Checkbox checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={t('Select {{name}}', { name: r.name })} onClick={(e) => e.stopPropagation()} />}
          <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
            {initials(r.name)}
          </span>
          <div className="min-w-0">
            <button type="button" className="truncate text-left text-[15px] font-semibold hover:underline" onClick={onFocus}>
              {r.name}
            </button>
            <div className="text-xs text-muted-foreground">
              {r.byAdmin ? t('Added by admin') : t('Asked {{when}}', { when: ageText(r.createdAt, t) })}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold', KIND_TAG[r.kind])}>{what}</span>
          {!pending && <StatusChip s={r.status} />}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div>
          <div className="text-xs text-muted-foreground">{t(r.fromDay === r.toDay ? 'When' : 'Dates')}</div>
          <div className="font-semibold">{when}</div>
        </div>
        {check.figure && (
          <div>
            <div className="text-xs text-muted-foreground">{check.figure.label}</div>
            <div className="font-semibold tabular-nums">{check.figure.value}</div>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted-foreground">{t('Reason')}</div>
          <div className="break-words">{r.reason ?? '—'}</div>
        </div>
      </div>
      {pending && check.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {check.tags.map((x) => (
            <span key={x.text} className={cn('rounded-full px-2.5 py-0.5 text-xs', TONE[x.tone])}>
              {x.tone === 'ok' && <CheckIcon className="mr-1 inline size-3" aria-hidden="true" />}
              {x.text}
            </span>
          ))}
        </div>
      )}
      {!pending && (r.decidedBy || r.decisionNote) && (
        <p className="text-xs text-muted-foreground">
          {r.decidedBy && !r.byAdmin ? `${r.decidedBy}${r.decisionNote ? ': ' : ''}` : ''}
          {r.decisionNote}
        </p>
      )}
      {canEdit && pending && (
        <div className="flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <Button onClick={() => approve.mutate()} disabled={approve.isPending} variant={check.over ? 'outline' : 'default'} className={cn(!check.over && 'bg-success text-white hover:bg-success/90')}>
            {approve.isPending ? <Spinner /> : <CheckIcon />} {t(check.over ? 'Approve anyway' : 'Approve')}
          </Button>
          <Button variant="outline" className="text-destructive-fg" onClick={onReject}>
            <XIcon /> {t('Not approve…')}
          </Button>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={t('Note to staff (optional)')} aria-label={t('Note to {{name}}', { name: r.name })} className="min-w-48 flex-1" />
        </div>
      )}
      {canEdit && r.status === 'APPROVED' && (
        <div onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            <Trash2Icon /> {t('Cancel this request')}
          </Button>
        </div>
      )}
    </Card>
  );
}

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ['attendance-requests'] });
  void qc.invalidateQueries({ queryKey: ['attendance-balances'] });
  void qc.invalidateQueries({ queryKey: ['attendance'] });
  void qc.invalidateQueries({ queryKey: ['attendance-sheet'] });
}

/** Right column: who else is away on the request's first day, and the person's leave this year. */
function SidePanel({ r, all, balances }: { r: AttendanceRequestDto | null; all: AttendanceRequestDto[]; balances: Map<string, PersonLeaveBalancesDto> }) {
  const { t } = useTranslation();
  if (!r) return null;
  const day = r.fromDay;
  const away = all.filter((o) => o.objectId !== r.objectId && OPEN_STATUSES.includes(o.status) && AWAY.includes(o.kind) && covers(o, day));
  const person = balances.get(r.objectId);
  const types = person?.balances.filter((b) => b.perYear !== null || b.used > 0) ?? [];
  return (
    <div className="space-y-4">
      <Card className="gap-3 p-4">
        <h3 className="font-semibold">
          {t('Who is away')} · {requestDaysLabel(day, day)}
        </h3>
        <p className="text-xs text-muted-foreground">{t('Check cover before you approve {{name}}.', { name: r.name })}</p>
        {away.length ? (
          <ul className="space-y-1.5 text-sm">
            {away.map((o) => (
              <li key={o.id} className="flex justify-between gap-2">
                <span>{o.name}</span>
                <span className={cn('text-xs', o.status === 'PENDING' ? 'text-warning-fg' : 'text-muted-foreground')}>
                  {o.kind === 'LEAVE' ? (o.leaveTypeName ?? t('Leave')) : t(REQUEST_KIND_LABELS[o.kind])}
                  {o.status === 'PENDING' ? ` · ${t('asking')}` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('Nobody else is on leave, on tour or working from home that day.')}</p>
        )}
      </Card>
      {person && types.length > 0 && (
        <Card className="gap-3 p-4">
          <h3 className="font-semibold">
            {r.name} · {t('leave this year')}
          </h3>
          <table className="w-full border-separate border-spacing-0 overflow-clip rounded-md border text-sm">
            <thead>
              <tr>
                <th scope="col" className="border-b bg-muted/50 px-3 py-2 text-left font-medium" style={{ width: '40%' }}>
                  {t('Type')}
                </th>
                <th scope="col" className="border-b bg-muted/50 px-3 py-2 text-right font-medium" style={{ width: '20%' }}>
                  {t('Taken')}
                </th>
                <th scope="col" className="border-b bg-muted/50 px-3 py-2 text-right font-medium" style={{ width: '20%' }}>
                  {t('Waiting')}
                </th>
                <th scope="col" className="border-b bg-muted/50 px-3 py-2 text-right font-medium" style={{ width: '20%' }}>
                  {t('Left')}
                </th>
              </tr>
            </thead>
            <tbody>
              {types.map((b, i) => (
                <tr key={b.leaveTypeId}>
                  <th scope="row" className={cn('px-3 py-2 text-left font-normal', i < types.length - 1 && 'border-b')}>
                    {b.name}
                  </th>
                  <td className={cn('px-3 py-2 text-right tabular-nums', i < types.length - 1 && 'border-b')}>{b.used}</td>
                  <td className={cn('px-3 py-2 text-right tabular-nums', i < types.length - 1 && 'border-b')}>{b.pending}</td>
                  <td className={cn('px-3 py-2 text-right font-semibold tabular-nums', i < types.length - 1 && 'border-b', b.left !== null && b.left <= 0 && 'text-destructive-fg')}>{b.left === null ? '—' : b.left}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground">
            {t('Leave year')} {person.year.label}
          </p>
        </Card>
      )}
    </div>
  );
}

/** Requests from staff: waiting ones as cards with what to check before deciding; leave balance per person below. */
export function RequestsTab({ canEdit, policy }: { canEdit: boolean; policy: AttendanceRequestPolicy | undefined }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>('PENDING');
  const [decision, setDecision] = useState<{ r: AttendanceRequestDto; mode: 'approve' | 'reject' | 'cancel' } | null>(null);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const p = policy ?? DEFAULT_REQUEST_POLICY;
  const todayDay = today();
  const thisMonth = todayDay.slice(0, 7);
  // Three months back to six ahead: enough for this month's limits, "who is away" and what was decided lately.
  const q = useQuery({
    queryKey: ['attendance-requests', 'board'],
    queryFn: ({ signal }) => api.get<AttendanceRequestDto[]>('/attendance/requests', { from: addDays(todayDay, -92), to: addDays(todayDay, 183) }, signal),
    refetchInterval: 60_000,
  });
  const bq = useQuery({ queryKey: ['attendance-balances'], queryFn: ({ signal }) => api.get<PersonLeaveBalancesDto[]>('/attendance/leave-balances', undefined, signal), enabled: p.leaveOn });
  const all = useMemo(() => q.data ?? [], [q.data]);
  const balances = useMemo(() => new Map((bq.data ?? []).map((x) => [x.objectId, x])), [bq.data]);
  const pendingAll = useMemo(() => all.filter((r) => r.status === 'PENDING').sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [all]);
  const shown = useMemo(() => {
    if (filter === 'PENDING') return pendingAll;
    if (filter === 'DECIDED') return all.filter((r) => r.status !== 'PENDING').sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt));
    return pendingAll.filter((r) => r.kind === filter);
  }, [all, pendingAll, filter]);
  const checks = useMemo(() => new Map(shown.map((r) => [r.id, checkOf(r, all, balances, p, t, todayDay)])), [shown, all, balances, p, t, todayDay]);
  const clean = shown.filter((r) => r.status === 'PENDING' && !checks.get(r.id)?.over);
  const chosen = shown.filter((r) => picked.has(r.id) && r.status === 'PENDING');
  const focused = shown.find((r) => r.id === focusId) ?? shown[0] ?? null;

  const approved = all.filter((r) => r.status === 'APPROVED');
  const onLeaveToday = approved.filter((r) => r.kind === 'LEAVE' && !r.half && covers(r, todayDay));
  const wfhToday = approved.filter((r) => r.kind === 'WFH' && covers(r, todayDay));
  const decidedMonth = all.filter((r) => (r.status === 'APPROVED' || r.status === 'REJECTED') && !r.byAdmin && r.decidedAt?.slice(0, 7) === thisMonth);
  const oldest = pendingAll[0];
  const names = (rows: AttendanceRequestDto[]) => [...new Set(rows.map((r) => r.name))].join(', ');

  const bulk = useMutation({
    mutationFn: async (rows: AttendanceRequestDto[]) => {
      let ok = 0;
      const failed: string[] = [];
      for (const r of rows) {
        try {
          await api.put(`/attendance/requests/${r.id}/decision`, { approve: true });
          ok++;
        } catch (e) {
          failed.push(`${r.name}: ${errorMessage(e)}`);
        }
      }
      return { ok, failed };
    },
    onSuccess: ({ ok, failed }) => {
      invalidateAll(qc);
      setPicked(new Set());
      if (ok) toast.success(t('{{n}} approved', { n: ok }));
      for (const f of failed) toast.error(f);
    },
  });

  const kindsOn = ATTENDANCE_REQUEST_KINDS.filter((k) => kindOn(k, p) || pendingAll.some((r) => r.kind === k));
  const chips: { key: Filter; label: string; count?: number }[] = [
    { key: 'PENDING', label: t('Waiting'), count: pendingAll.length },
    ...kindsOn.map((k) => ({ key: k as Filter, label: t(REQUEST_KIND_LABELS[k]), count: pendingAll.filter((r) => r.kind === k).length })),
    { key: 'DECIDED', label: t('Decided') },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canEdit && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> {t('Add for staff')}
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={t('Waiting for you')} value={pendingAll.length} tone={pendingAll.length ? 'warn' : undefined} hint={oldest ? t('Oldest asked {{when}}', { when: ageText(oldest.createdAt, t) }) : t('Nothing waiting')} />
        <Tile label={t('On leave today')} value={onLeaveToday.length} hint={names(onLeaveToday) || undefined} />
        <Tile label={t('Work from home today')} value={wfhToday.length} hint={names(wfhToday) || undefined} />
        <Tile label={t('Decided this month')} value={decidedMonth.length} hint={t('{{a}} approved · {{r}} not approved', { a: decidedMonth.filter((r) => r.status === 'APPROVED').length, r: decidedMonth.filter((r) => r.status === 'REJECTED').length })} />
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-[999_1_560px] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('Show')}>
              {chips.map((c) => (
                <button key={c.key} type="button" aria-pressed={filter === c.key} onClick={() => (setFilter(c.key), setPicked(new Set()), setFocusId(null))} className={cn('h-9 rounded-full border px-3.5 text-sm', filter === c.key ? 'border-foreground bg-foreground font-semibold text-background' : 'hover:bg-muted')}>
                  {c.label}
                  {c.count ? ` (${c.count})` : ''}
                </button>
              ))}
            </div>
            {canEdit && filter !== 'DECIDED' && clean.length > 0 && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={clean.length > 0 && clean.every((r) => picked.has(r.id))} onCheckedChange={(v) => setPicked(v === true ? new Set(clean.map((r) => r.id)) : new Set())} />
                {t('Select all with no problems ({{n}})', { n: clean.length })}
              </label>
            )}
          </div>
          {q.isPending ? (
            <Skeleton className="h-48" />
          ) : !shown.length ? (
            <Card className="p-0">
              <EmptyState icon={CalendarClockIcon} title={t(filter === 'DECIDED' ? 'No decided requests in the last 3 months' : 'Nothing waiting for approval')} description={t('Staff ask in the Tracker app (Attendance tab): leave, work from home, permission, on duty, on tour or an attendance correction.')} />
            </Card>
          ) : (
            shown.map((r) => (
              <RequestCard
                key={r.id}
                r={r}
                check={checks.get(r.id) ?? { figure: null, tags: [], over: false }}
                canEdit={canEdit}
                selected={picked.has(r.id)}
                focused={focused?.id === r.id && shown.length > 1}
                onSelect={(on) => setPicked((s) => {
                  const n = new Set(s);
                  if (on) n.add(r.id);
                  else n.delete(r.id);
                  return n;
                })}
                onFocus={() => setFocusId(r.id)}
                onReject={() => setDecision({ r, mode: 'reject' })}
                onCancel={() => setDecision({ r, mode: 'cancel' })}
              />
            ))
          )}
          {canEdit && chosen.length > 0 && (
            <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-foreground px-4 py-3 text-background shadow-lg">
              <span className="text-sm">{chosen.length === 1 ? t('1 selected · {{name}}', { name: chosen[0].name }) : t('{{n}} selected', { n: chosen.length })}</span>
              <span className="flex gap-2">
                <Button size="sm" className="bg-success text-white hover:bg-success/90" disabled={bulk.isPending} onClick={() => bulk.mutate(chosen)}>
                  {bulk.isPending ? <Spinner /> : <CheckIcon />} {t('Approve selected')}
                </Button>
                <Button size="sm" variant="outline" className="border-background/40 bg-transparent text-background hover:bg-background/10" onClick={() => setPicked(new Set())}>
                  {t('Clear')}
                </Button>
              </span>
            </div>
          )}
        </div>
        <div className="min-w-0 flex-[1_1_320px]">
          <SidePanel r={focused} all={all} balances={balances} />
        </div>
      </div>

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

      {toggle('On duty', 'Hours away on work on one day (a client visit, the bank, an event). Approved on-duty time counts as worked.', p.onDutyOn !== false, (onDutyOn) => set({ onDutyOn }))}
      {toggle('On tour', 'Days away on work (another city, a site). Each approved day counts as present for the whole shift, without overtime.', p.tourOn !== false, (tourOn) => set({ tourOn }))}
      {toggle('Attendance correction', 'Staff ask to fix a day’s in and out time (forgot the phone, phone was off). Once approved, the time between counts as worked.', p.correctionOn !== false, (correctionOn) => set({ correctionOn }))}
      {p.correctionOn !== false && (
        <Field label={t('Corrections a month (per person)')} htmlFor="req-corr" className="w-72">
          <Input id="req-corr" type="number" min={0} max={31} className="w-24" value={p.correctionMaxPerMonth ?? 3} onChange={(e) => set({ correctionMaxPerMonth: Math.max(0, Math.min(31, Math.round(Number(e.target.value) || 0))) })} disabled={disabled} />
        </Field>
      )}

      {(p.leaveOn || p.permissionOn || p.onDutyOn !== false || p.tourOn !== false || p.correctionOn !== false) && (
        <Field label={t('Requests for past days (days back)')} htmlFor="req-back" hint={t('E.g. sick leave, a permission or a correction asked after the day. 0 = from today on. Work from home is always asked in advance.')} className="max-w-md">
          <Input id="req-back" type="number" min={0} max={31} className="w-24" value={p.backDays} onChange={(e) => set({ backDays: Math.max(0, Math.min(31, Math.round(Number(e.target.value) || 0))) })} disabled={disabled} />
        </Field>
      )}
    </div>
  );
}
