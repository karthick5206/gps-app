import {
  DEFAULT_NOTIFY,
  DEFAULT_PROOF,
  JOB_ACTIVE,
  JOB_CLOSED,
  JOB_FIELD_TYPE_LABELS,
  JOB_FIELD_TYPES,
  JOB_NOTIFY_CHANNELS,
  JOB_NOTIFY_STEPS,
  JOB_PRIORITIES,
  JOB_PRIORITY_LABELS,
  JOB_STATUS_LABELS,
  type JobCustomerDto,
  type JobDetailDto,
  type JobDto,
  type JobFieldDef,
  type JobFieldType,
  type JobNotifyRules,
  type JobPriority,
  type JobProofRules,
  type JobStatus,
  type JobTypeDto,
  type ProofMode,
  COLLECT_METHOD_LABELS,
  JOB_PLAN_EVERY,
  JOB_PLAN_EVERY_LABELS,
  planOccurrence,
  type JobPlanEvery,
} from '@veetracer/shared';
import { CheckIcon, FileTextIcon, RepeatIcon, ImageOffIcon, MapPinIcon, PhoneIcon, PlusIcon, StarIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormError } from '@/components/form-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Combobox } from '@/components/ui/multi-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/features/auth/auth-context';
import { LocationPickerMap } from '@/features/photo-notes/LocationPickerMap';
import { getReportTimeZone, todayInZone } from '@/features/reports/report-time';

const shiftDay = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
import { downloadFile, errorMessage, fetchBlob } from '@/lib/api';
import { cn } from '@/lib/utils';
import { jobPhotoPath, jobsApi, useJob, useJobCustomers, useJobsMutation, useJobStaff, useJobTypes } from './api';

export const hhmm = (min: number | null) => (min === null ? '' : `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`);
const toMin = (v: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export const STATUS_VARIANT: Record<JobStatus, 'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'info' | 'neutral' | 'muted'> = {
  PENDING_APPROVAL: 'warning',
  UNASSIGNED: 'neutral',
  ASSIGNED: 'secondary',
  ACCEPTED: 'info',
  ON_THE_WAY: 'info',
  ARRIVED: 'default',
  IN_PROGRESS: 'default',
  COMPLETED: 'success',
  FAILED: 'destructive',
  CANCELLED: 'muted',
  REJECTED: 'muted',
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const { t } = useTranslation();
  return <Badge variant={STATUS_VARIANT[status]}>{t(JOB_STATUS_LABELS[status])}</Badge>;
}

export function windowText(j: Pick<JobDto, 'windowFrom' | 'windowTo'>, anyTime: string) {
  if (j.windowFrom === null && j.windowTo === null) return anyTime;
  return `${hhmm(j.windowFrom) || '—'}–${hhmm(j.windowTo) || '—'}`;
}

// ───────────── job form ─────────────

export function JobFormDialog({ open, onOpenChange, job, defaultDay, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; job?: JobDto | null; defaultDay: string; onSaved?: (j: JobDetailDto) => void }) {
  const { t } = useTranslation();
  const types = useJobTypes();
  const [custQ, setCustQ] = useState('');
  const customers = useJobCustomers(custQ);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<JobPriority>('NORMAL');
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [contactName, setContactName] = useState('');
  const [contactMobile, setContactMobile] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [address, setAddress] = useState('');
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [radiusM, setRadiusM] = useState('150');
  const [day, setDay] = useState(defaultDay);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const staff = useJobStaff(pos);
  const save = useJobsMutation((b: unknown) => (job ? jobsApi.update(job.id, b) : jobsApi.create(b)));

  useEffect(() => {
    if (!open) return;
    save.reset();
    setTried(false);
    setTypeId(job?.typeId ?? null);
    setTitle(job?.title ?? '');
    setDescription(job?.description ?? '');
    setPriority(job?.priority ?? 'NORMAL');
    setCustomerId(job?.customerId ?? null);
    setContactName(job?.contactName ?? '');
    setContactMobile(job?.contactMobile?.replace(/^\+91/, '') ?? '');
    setContactEmail(job?.contactEmail ?? '');
    setAddress(job?.address ?? '');
    setPos(job && job.lat !== null && job.lng !== null ? { lat: job.lat, lng: job.lng } : null);
    setRadiusM(String(job?.radiusM ?? 150));
    setDay(job?.day ?? defaultDay);
    setFrom(hhmm(job?.windowFrom ?? null));
    setTo(hhmm(job?.windowTo ?? null));
    setAssigneeId(job?.assigneeId ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, job?.id]);

  useEffect(() => {
    if (!typeId && types.data?.length && open && !job) setTypeId(types.data.find((x) => x.isActive)?.id ?? null);
  }, [types.data, typeId, open, job]);

  const pickCustomer = (id: string | null) => {
    setCustomerId(id);
    const c = customers.data?.find((x) => x.id === id);
    if (!c) return;
    if (!title) setTitle(c.name);
    setContactName(c.contactName ?? '');
    setContactMobile(c.mobile?.replace(/^\+91/, '') ?? '');
    setContactEmail(c.email ?? '');
    setAddress(c.address ?? '');
    if (c.lat !== null && c.lng !== null) setPos({ lat: c.lat, lng: c.lng });
    setRadiusM(String(c.radiusM));
  };

  const submit = () => {
    setTried(true);
    if (!typeId || !title.trim() || !day) return;
    save.mutate(
      {
        typeId,
        title: title.trim(),
        description: description.trim() || null,
        priority,
        customerId,
        contactName: contactName.trim() || null,
        contactMobile: contactMobile.trim() || null,
        contactEmail: contactEmail.trim() || null,
        address: address.trim() || null,
        lat: pos?.lat ?? null,
        lng: pos?.lng ?? null,
        radiusM: Number(radiusM) || 150,
        day,
        windowFrom: toMin(from),
        windowTo: toMin(to),
        assigneeId,
      },
      {
        onSuccess: (j) => {
          toast.success(job ? t('Job saved') : t('Job {{n}} created', { n: (j as JobDetailDto).number }));
          onSaved?.(j as JobDetailDto);
          onOpenChange(false);
        },
      },
    );
  };

  const staffOptions = (staff.data ?? []).map((s) => ({
    value: s.objectId,
    label: s.suggested ? `★ ${s.name}` : s.name,
    description: [
      s.suggested ? t('Suggested') : null,
      s.onLeave ? t('On leave today') : null,
      s.distanceKm != null ? (s.etaMin != null ? t('{{km}} km · about {{min}} min', { km: s.distanceKm, min: s.etaMin }) : t('{{km}} km away', { km: s.distanceKm })) : null,
      s.stale && !s.onLeave ? t('location not recent') : null,
      s.busyNow ? t('at a job now') : null,
      t('{{n}} open today', { n: s.openToday }),
    ]
      .filter(Boolean)
      .join(' · '),
  }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{job ? t('Edit job {{n}}', { n: job.number }) : t('New job')}</DialogTitle>
          <DialogDescription>{t('Who goes where, when, and what they must do there.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Job type')} required error={tried && !typeId ? t('Choose a job type') : undefined}>
            <Select value={typeId ?? ''} onValueChange={setTypeId}>
              <SelectTrigger>
                <SelectValue placeholder={t('Choose…')} />
              </SelectTrigger>
              <SelectContent>
                {(types.data ?? []).filter((x) => x.isActive || x.id === typeId).map((x) => (
                  <SelectItem key={x.id} value={x.id}>
                    {x.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t('Customer')} hint={t('Optional. Fills the contact and place.')}>
            <Combobox value={customerId} onChange={pickCustomer} onSearch={setCustQ} loading={customers.isFetching} options={(customers.data ?? []).map((c) => ({ value: c.id, label: c.name, description: c.address ?? undefined }))} placeholder={t('Choose a customer')} />
          </Field>
          <Field label={t('Title')} required className="sm:col-span-2" error={tried && !title.trim() ? t('Give the job a title') : undefined}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={t('e.g. AC service, delivery, collection')} />
          </Field>
          <Field label={t('Details for staff')} className="sm:col-span-2">
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} rows={2} />
          </Field>
          <Field label={t('Date')} required>
            <div className="flex items-center gap-1.5">
              <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} className="flex-1" />
              {[0, 1].map((n) => {
                const d = shiftDay(todayInZone(getReportTimeZone()), n);
                return (
                  <Button key={n} type="button" size="sm" variant={day === d ? 'default' : 'outline'} onClick={() => setDay(d)}>
                    {n === 0 ? t('Today') : t('Tomorrow')}
                  </Button>
                );
              })}
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('From')} hint={t('Empty = any time')}>
              <Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t('To')}>
              <Input type="time" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
          <Field label={t('Priority')}>
            <Select value={priority} onValueChange={(v) => setPriority(v as JobPriority)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {JOB_PRIORITIES.map((p) => (
                  <SelectItem key={p} value={p}>
                    {t(JOB_PRIORITY_LABELS[p])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t('Assign to')} hint={pos ? t('Nearest staff first') : t('Pick the place to see who is nearest')}>
            <Combobox value={assigneeId} onChange={setAssigneeId} options={staffOptions} loading={staff.isFetching} placeholder={t('Not assigned yet')} />
          </Field>
          <Field label={t('Contact name')}>
            <Input value={contactName} onChange={(e) => setContactName(e.target.value)} maxLength={80} />
          </Field>
          <Field label={t('Contact mobile')} hint={t('For customer messages and the customer code')}>
            <Input value={contactMobile} onChange={(e) => setContactMobile(e.target.value)} inputMode="tel" maxLength={14} />
          </Field>
          <Field label={t('Contact e-mail')}>
            <Input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} maxLength={200} />
          </Field>
          <Field label={t('Arrival radius (m)')} hint={t('Arrived is set automatically inside this distance')}>
            <Input type="number" min={30} max={2000} value={radiusM} onChange={(e) => setRadiusM(e.target.value)} />
          </Field>
          <Field label={t('Address')} className="sm:col-span-2">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} />
          </Field>
          <div className="grid gap-1.5 sm:col-span-2">
            <span className="text-sm font-medium">{t('Place on the map')}</span>
            <LocationPickerMap position={pos} onChange={setPos} className="h-56 rounded-md border" />
            <p className="text-xs text-muted-foreground">{pos ? `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}` : t('Click the map or search a place')}</p>
          </div>
          <div className="sm:col-span-2"><FormError message={save.error ? errorMessage(save.error) : null} /></div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={submit} disabled={save.isPending}>
            {save.isPending && <Spinner />}
            {job ? t('Save') : t('Create job')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── job detail ─────────────

function JobPhoto({ jobId, photoId, alt }: { jobId: string; photoId: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    let u: string | null = null;
    fetchBlob(jobPhotoPath(jobId, photoId, 'thumb'))
      .then((b) => {
        if (!alive) return;
        u = URL.createObjectURL(b);
        setUrl(u);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [jobId, photoId]);
  const open = () =>
    fetchBlob(jobPhotoPath(jobId, photoId, 'full'))
      .then((b) => window.open(URL.createObjectURL(b), '_blank', 'noopener'))
      .catch(() => undefined);
  if (error)
    return (
      <div className="flex size-24 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <ImageOffIcon className="size-5" />
      </div>
    );
  if (!url) return <Skeleton className="size-24 rounded-md" />;
  return (
    <button type="button" onClick={open} className="overflow-hidden rounded-md border focus-visible:ring-2 focus-visible:ring-ring">
      <img src={url} alt={alt} className="size-24 object-cover" />
    </button>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export function JobDetailSheet({ jobId, onOpenChange, onEdit }: { jobId: string | null; onOpenChange: (o: boolean) => void; onEdit: (j: JobDto) => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const job = useJob(jobId);
  const tz = getReportTimeZone();
  const [reasonFor, setReasonFor] = useState<JobStatus | null>(null);
  const [reason, setReason] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [recurring, setRecurring] = useState(false);
  const status = useJobsMutation((v: { status: JobStatus; note?: string }) => jobsApi.status(jobId!, v.status, v.note));
  const remove = useJobsMutation(() => jobsApi.remove(jobId!));
  const j = job.data;
  const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: tz, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const canEdit = can('jobs', 'edit');
  const act = (s: JobStatus, note?: string) =>
    status.mutate(
      { status: s, note },
      {
        onSuccess: () => {
          toast.success(t('Job updated'));
          setReasonFor(null);
          setReason('');
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <Sheet open={!!jobId} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-xl">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            {j ? `${j.number} · ${j.title}` : t('Job')}
            {j && <JobStatusBadge status={j.status} />}
          </SheetTitle>
          <SheetDescription>{j ? `${j.typeName} · ${j.day} · ${windowText(j, t('Any time'))}` : ''}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {!j ? (
            <Skeleton className="h-40" />
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {j.status === 'COMPLETED' && (
                  <Button size="sm" variant="outline" onClick={() => downloadFile(`/jobs/${j.id}/report.pdf`, `Service-report-${j.number}.pdf`).catch((e) => toast.error(errorMessage(e)))}>
                    <FileTextIcon /> {t('Service report (PDF)')}
                  </Button>
                )}
                {can('jobs', 'create') && (
                  <Button size="sm" variant="outline" onClick={() => setRecurring(true)}>
                    <RepeatIcon /> {t('Make it recurring')}
                  </Button>
                )}
              </div>
              <RecurringDialog job={recurring ? j : null} onClose={() => setRecurring(false)} />
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  {j.status === 'PENDING_APPROVAL' && (
                    <>
                      <Button size="sm" onClick={() => act('ACCEPTED')} disabled={status.isPending}>
                        <CheckIcon /> {t('Approve')}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setReasonFor('REJECTED')}>
                        <XIcon /> {t('Reject')}
                      </Button>
                    </>
                  )}
                  {!JOB_CLOSED.includes(j.status) && j.status !== 'PENDING_APPROVAL' && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => onEdit(j)}>
                        {t('Edit / reassign')}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => act('COMPLETED')} disabled={status.isPending}>
                        {t('Mark completed')}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setReasonFor('CANCELLED')}>
                        {t('Cancel job')}
                      </Button>
                    </>
                  )}
                  {can('jobs', 'delete') && ['UNASSIGNED', 'ASSIGNED', 'CANCELLED', 'REJECTED', 'PENDING_APPROVAL'].includes(j.status) && (
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirmDelete(true)}>
                      <Trash2Icon /> {t('Delete')}
                    </Button>
                  )}
                </div>
              )}
              {reasonFor && (
                <div className="space-y-2 rounded-md border p-3">
                  <Field label={reasonFor === 'REJECTED' ? t('Why is it rejected?') : t('Why is it cancelled?')} required>
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300} />
                  </Field>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => act(reasonFor, reason)} disabled={!reason.trim() || status.isPending}>
                      {t('Confirm')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setReasonFor(null)}>
                      {t('Back')}
                    </Button>
                  </div>
                </div>
              )}
              <dl className="space-y-2">
                <Row label={t('Assigned to')}>{j.assigneeName ?? t('Not assigned')}</Row>
                <Row label={t('Customer')}>{j.customerName ?? j.contactName ?? '—'}</Row>
                {j.contactMobile && (
                  <Row label={t('Mobile')}>
                    <a href={`tel:${j.contactMobile}`} className="inline-flex items-center gap-1 hover:underline">
                      <PhoneIcon className="size-3" />
                      {j.contactMobile}
                    </a>
                  </Row>
                )}
                {j.address && (
                  <Row label={t('Address')}>
                    {j.lat !== null && j.lng !== null ? (
                      <a href={`https://www.google.com/maps/search/?api=1&query=${j.lat},${j.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                        <MapPinIcon className="size-3" />
                        {j.address}
                      </a>
                    ) : (
                      j.address
                    )}
                  </Row>
                )}
                {j.description && <Row label={t('Details')}>{j.description}</Row>}
                <Row label={t('Priority')}>{t(JOB_PRIORITY_LABELS[j.priority])}</Row>
                {j.travelKm !== null && <Row label={t('Travel')}>{t('{{km}} km', { km: j.travelKm })}</Row>}
                {j.onSiteMin !== null && <Row label={t('On site')}>{t('{{n}} min', { n: j.onSiteMin })}</Row>}
                {j.late && <Row label={t('Late')}>{t('Finished after the time window')}</Row>}
                {(j.completedDistM !== null || j.arrivedDistM !== null) && (
                  <Row label={t('Place check')}>
                    <span className={cn(j.awayFromPlace && 'font-medium text-destructive')}>
                      {j.awayFromPlace
                        ? t('{{step}} {{d}} away from the job place', { step: j.completedDistM !== null ? t('Completed') : t('Arrived'), d: distText(j.completedDistM ?? j.arrivedDistM!) })
                        : t('At the job place ({{d}})', { d: distText(j.completedDistM ?? j.arrivedDistM!) })}
                    </span>
                  </Row>
                )}
                {j.lat !== null && j.status === 'COMPLETED' && j.completedDistM === null && <Row label={t('Place check')}>{t('No phone location when completed')}</Row>}
                {j.doneTooFast && <Row label={t('Done too fast')}><span className="font-medium text-warning">{t('Arrived and completed within a minute')}</span></Row>}
                {j.closeReason && <Row label={t('Reason')}>{j.closeReason}</Row>}
                {j.collected !== null && (
                  <Row label={t('Collected')}>
                    ₹{j.collected.toLocaleString('en-IN')}
                    {j.collectMethod ? ` · ${t(COLLECT_METHOD_LABELS[j.collectMethod])}` : ''}
                    {j.collectRef ? ` · ${j.collectRef}` : ''}
                  </Row>
                )}
                {j.planId && <Row label={t('Recurring')}>{t('Made by a recurring job')}</Row>}
                {j.note && <Row label={t('Staff note')}>{j.note}</Row>}
                {j.otpVerified && <Row label={t('Customer code')}>{t('Verified')}</Row>}
                {j.rating !== null && (
                  <Row label={t('Customer rating')}>
                    <span className="inline-flex items-center gap-0.5">
                      {Array.from({ length: 5 }, (_, i) => (
                        <StarIcon key={i} className={cn('size-4', i < j.rating! ? 'fill-warning text-warning' : 'text-muted-foreground')} />
                      ))}
                    </span>
                  </Row>
                )}
              </dl>
              {j.orderItems.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">{t('Order taken')}</h3>
                  <table className="w-full text-sm">
                    <tbody>
                      {j.orderItems.map((x, i) => (
                        <tr key={i} className="border-b last:border-0">
                          <td className="py-1">{x.name}</td>
                          <td className="py-1 text-right tabular-nums">{x.qty}</td>
                          <td className="py-1 text-right tabular-nums">{x.rate ? `₹${(x.qty * x.rate).toLocaleString('en-IN')}` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {j.orderItems.some((x) => x.rate) && <p className="text-right text-sm font-medium">{t('Total')} ₹{j.orderItems.reduce((n, x) => n + x.qty * x.rate, 0).toLocaleString('en-IN')}</p>}
                </section>
              )}
              {j.type.fields.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">{t('Form')}</h3>
                  <dl className="space-y-1">
                    {j.type.fields.map((f) => {
                      const v = j.answers[f.id];
                      const shown = v === undefined || v === null || v === '' ? '—' : typeof v === 'boolean' ? (v ? t('Yes') : t('No')) : Array.isArray(v) ? v.join(', ') : String(v);
                      return (
                        <Row key={f.id} label={f.label}>
                          {shown}
                        </Row>
                      );
                    })}
                  </dl>
                </section>
              )}
              {j.photos.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">{t('Photos and signature')}</h3>
                  <div className="flex flex-wrap gap-2">
                    {j.photos.map((p) => (
                      <div key={p.id} className="space-y-1 text-center">
                        <JobPhoto jobId={j.id} photoId={p.id} alt={p.kind === 'SIGNATURE' ? t('Signature') : t('Photo')} />
                        <p className="text-xs text-muted-foreground">{p.kind === 'SIGNATURE' ? t('Signature') : time(p.takenAt)}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">{t('Timeline')}</h3>
                <ol className="space-y-2 border-l pl-4">
                  {j.events.map((e, i) => (
                    <li key={i} className="relative text-sm">
                      <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-card bg-primary" aria-hidden />
                      <span className="font-medium">{t(JOB_STATUS_LABELS[e.status])}</span>
                      <span className="text-muted-foreground"> · {time(e.at)}</span>
                      {e.by && <span className="text-muted-foreground"> · {e.by}</span>}
                      {e.distM !== null && <span className={cn(e.away ? 'font-medium text-destructive' : 'text-muted-foreground')}> · {e.away ? t('{{d}} away', { d: distText(e.distM) }) : distText(e.distM)}</span>}
                      {e.auto && <Badge variant="muted" className="ml-1">{t('Automatic')}</Badge>}
                      {e.note && <p className="text-muted-foreground">{e.note}</p>}
                    </li>
                  ))}
                </ol>
              </section>
            </>
          )}
        </div>
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={t('Delete this job?')}
          description={t('The job and its history are removed for good.')}
          destructive
          pending={remove.isPending}
          onConfirm={() =>
            remove.mutate(undefined, {
              onSuccess: () => {
                setConfirmDelete(false);
                onOpenChange(false);
                toast.success(t('Job deleted'));
              },
              onError: (e) => toast.error(errorMessage(e)),
            })
          }
        />
      </SheetContent>
    </Sheet>
  );
}

// ───────────── job type ─────────────

const PROOF_LABEL: Record<ProofMode, string> = { OFF: 'Off', OPTIONAL: 'Optional', REQUIRED: 'Required' };
const STEP_LABEL: Record<(typeof JOB_NOTIFY_STEPS)[number], string> = { ASSIGNED: 'Job scheduled', ON_THE_WAY: 'On the way (with tracking link)', ARRIVED: 'Arrived', COMPLETED: 'Completed (with rating link)', FAILED: 'Could not complete' };
const CHANNEL_LABEL: Record<(typeof JOB_NOTIFY_CHANNELS)[number], string> = { SMS: 'SMS', EMAIL: 'E-mail', ARATTAI: 'Arattai' };

function ProofSelect({ label, value, onChange }: { label: string; value: ProofMode; onChange: (v: ProofMode) => void }) {
  const { t } = useTranslation();
  return (
    <Field label={label}>
      <Select value={value} onValueChange={(v) => onChange(v as ProofMode)}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(['OFF', 'OPTIONAL', 'REQUIRED'] as ProofMode[]).map((m) => (
            <SelectItem key={m} value={m}>
              {t(PROOF_LABEL[m])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

const slug = (label: string, taken: Set<string>) => {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 30) || 'field';
  let id = /^[a-z]/.test(base) ? base : `f_${base}`;
  let n = 2;
  while (taken.has(id)) id = `${base}_${n++}`;
  return id;
};

export function JobTypeDialog({ open, onOpenChange, type }: { open: boolean; onOpenChange: (o: boolean) => void; type?: JobTypeDto | null }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#0f766e');
  const [durationMin, setDurationMin] = useState('30');
  const [proof, setProof] = useState<JobProofRules>(DEFAULT_PROOF);
  const [fields, setFields] = useState<(JobFieldDef & { optionsText?: string })[]>([]);
  const [notify, setNotify] = useState<JobNotifyRules>(DEFAULT_NOTIFY);
  const [active, setActive] = useState(true);
  const save = useJobsMutation((b: unknown) => (type ? jobsApi.updateType(type.id, b) : jobsApi.createType(b)));

  useEffect(() => {
    if (!open) return;
    save.reset();
    setName(type?.name ?? '');
    setColor(type?.color ?? '#0f766e');
    setDurationMin(String(type?.durationMin ?? 30));
    setProof(type?.proof ?? DEFAULT_PROOF);
    setFields((type?.fields ?? []).map((f) => ({ ...f, optionsText: (f.options ?? []).join(', ') })));
    setNotify(type?.notify ?? DEFAULT_NOTIFY);
    setActive(type?.isActive ?? true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, type?.id]);

  const addField = () => setFields((f) => [...f, { id: '', label: '', type: 'TEXT', required: false, optionsText: '' }]);
  const setField = (i: number, patch: Partial<JobFieldDef & { optionsText?: string }>) => setFields((list) => list.map((f, k) => (k === i ? { ...f, ...patch } : f)));
  const toggle = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const submit = () => {
    const taken = new Set<string>();
    const out: JobFieldDef[] = fields
      .filter((f) => f.label.trim())
      .map((f) => {
        const id = f.id || slug(f.label, taken);
        taken.add(id);
        const choice = f.type === 'CHOICE' || f.type === 'MULTI_CHOICE';
        return { id, label: f.label.trim(), type: f.type, required: f.required, ...(choice ? { options: (f.optionsText ?? '').split(',').map((o) => o.trim()).filter(Boolean) } : {}) };
      });
    save.mutate(
      { name: name.trim(), color, durationMin: Number(durationMin) || 30, proof, fields: out, notify, isActive: active },
      {
        onSuccess: () => {
          toast.success(t('Job type saved'));
          onOpenChange(false);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{type ? t('Edit job type') : t('New job type')}</DialogTitle>
          <DialogDescription>{t('The form staff fill in, the proof needed to close a job, and the messages your customers get.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem_8rem]">
            <Field label={t('Name')} required>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={t('e.g. Installation, Service, Delivery, Collection')} />
            </Field>
            <Field label={t('Colour')}>
              <Input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-9 p-1" />
            </Field>
            <Field label={t('Time on site (min)')}>
              <Input type="number" min={5} max={1440} value={durationMin} onChange={(e) => setDurationMin(e.target.value)} />
            </Field>
          </div>

          <section className="space-y-3">
            <h3 className="text-sm font-semibold">{t('Proof needed to complete')}</h3>
            <div className="grid gap-3 sm:grid-cols-4">
              <ProofSelect label={t('Photo')} value={proof.photo} onChange={(v) => setProof({ ...proof, photo: v })} />
              <ProofSelect label={t('Note')} value={proof.note} onChange={(v) => setProof({ ...proof, note: v })} />
              <ProofSelect label={t('Customer signature')} value={proof.signature} onChange={(v) => setProof({ ...proof, signature: v })} />
              <ProofSelect label={t('Customer code (OTP)')} value={proof.customerOtp} onChange={(v) => setProof({ ...proof, customerOtp: v })} />
            </div>
            <div className="flex flex-wrap items-center gap-6">
              {proof.photo === 'REQUIRED' && (
                <label className="flex items-center gap-2 text-sm">
                  {t('At least')}
                  <Input type="number" min={1} max={10} value={proof.minPhotos} onChange={(e) => setProof({ ...proof, minPhotos: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })} className="h-8 w-16" />
                  {t('photos')}
                </label>
              )}
              <Field label={t('If staff are away from the job place')}>
                <Select value={proof.placeCheck} onValueChange={(v) => setProof({ ...proof, placeCheck: v as JobProofRules['placeCheck'], mustBeOnSite: v === 'BLOCK' })}>
                  <SelectTrigger className="w-80">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="FLAG">{t('Allow, and mark it for me (recommended)')}</SelectItem>
                    <SelectItem value="BLOCK">{t("Don't allow Arrived / Complete")}</SelectItem>
                    <SelectItem value="OFF">{t("Don't check the place")}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t('Form fields')}</h3>
              <Button size="sm" variant="outline" onClick={addField} disabled={fields.length >= 30}>
                <PlusIcon /> {t('Add field')}
              </Button>
            </div>
            {fields.length === 0 && <p className="text-sm text-muted-foreground">{t('No form. Add fields like meter reading, part used, amount collected, customer feedback.')}</p>}
            {fields.map((f, i) => (
              <div key={i} className="grid items-end gap-2 rounded-md border p-2 sm:grid-cols-[1fr_10rem_1fr_auto_auto]">
                <Field label={t('Label')}>
                  <Input value={f.label} onChange={(e) => setField(i, { label: e.target.value })} maxLength={80} />
                </Field>
                <Field label={t('Type')}>
                  <Select value={f.type} onValueChange={(v) => setField(i, { type: v as JobFieldType })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {JOB_FIELD_TYPES.map((x) => (
                        <SelectItem key={x} value={x}>
                          {t(JOB_FIELD_TYPE_LABELS[x])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label={t('Options (comma separated)')}>
                  <Input value={f.optionsText ?? ''} onChange={(e) => setField(i, { optionsText: e.target.value })} disabled={f.type !== 'CHOICE' && f.type !== 'MULTI_CHOICE'} />
                </Field>
                <label className="flex h-9 items-center gap-2 text-sm">
                  <Switch checked={f.required} onCheckedChange={(v) => setField(i, { required: v })} />
                  {t('Required')}
                </label>
                <Button size="icon" variant="ghost" onClick={() => setFields((l) => l.filter((_, k) => k !== i))} aria-label={t('Remove field')}>
                  <Trash2Icon />
                </Button>
              </div>
            ))}
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-semibold">{t('Customer messages')}</h3>
            <div className="flex flex-wrap gap-4">
              {JOB_NOTIFY_CHANNELS.map((c) => (
                <label key={c} className="flex items-center gap-2 text-sm">
                  <Switch checked={notify.channels.includes(c)} onCheckedChange={() => setNotify({ ...notify, channels: toggle(notify.channels, c) })} />
                  {t(CHANNEL_LABEL[c])}
                </label>
              ))}
            </div>
            {notify.channels.length > 0 && (
              <div className="flex flex-wrap gap-4">
                {JOB_NOTIFY_STEPS.map((s) => (
                  <label key={s} className="flex items-center gap-2 text-sm">
                    <Switch checked={notify.steps.includes(s)} onCheckedChange={() => setNotify({ ...notify, steps: toggle(notify.steps, s) })} />
                    {t(STEP_LABEL[s])}
                  </label>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">{t('Messages go to the job’s contact mobile / e-mail. SMS needs a registered SMS template; Arattai uses your connected Arattai Business account.')}</p>
          </section>

          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} />
            {t('Active (can be chosen for new jobs)')}
          </label>
          <div className="sm:col-span-2"><FormError message={save.error ? errorMessage(save.error) : null} /></div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={submit} disabled={save.isPending || !name.trim()}>
            {save.isPending && <Spinner />}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── customer ─────────────

export function CustomerDialog({ open, onOpenChange, customer }: { open: boolean; onOpenChange: (o: boolean) => void; customer?: JobCustomerDto | null }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [radiusM, setRadiusM] = useState('150');
  const [notes, setNotes] = useState('');
  const save = useJobsMutation((b: unknown) => (customer ? jobsApi.updateCustomer(customer.id, b) : jobsApi.createCustomer(b)));

  useEffect(() => {
    if (!open) return;
    save.reset();
    setName(customer?.name ?? '');
    setContactName(customer?.contactName ?? '');
    setMobile(customer?.mobile?.replace(/^\+91/, '') ?? '');
    setEmail(customer?.email ?? '');
    setAddress(customer?.address ?? '');
    setPos(customer && customer.lat !== null && customer.lng !== null ? { lat: customer.lat, lng: customer.lng } : null);
    setRadiusM(String(customer?.radiusM ?? 150));
    setNotes(customer?.notes ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, customer?.id]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{customer ? t('Edit customer') : t('New customer')}</DialogTitle>
          <DialogDescription>{t('A customer or site your staff visit. Its place is used for automatic arrival.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Name')} required className="sm:col-span-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field label={t('Contact name')}>
            <Input value={contactName} onChange={(e) => setContactName(e.target.value)} maxLength={80} />
          </Field>
          <Field label={t('Mobile')}>
            <Input value={mobile} onChange={(e) => setMobile(e.target.value)} inputMode="tel" maxLength={14} />
          </Field>
          <Field label={t('E-mail')}>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} />
          </Field>
          <Field label={t('Arrival radius (m)')}>
            <Input type="number" min={30} max={2000} value={radiusM} onChange={(e) => setRadiusM(e.target.value)} />
          </Field>
          <Field label={t('Address')} className="sm:col-span-2">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} />
          </Field>
          <div className="grid gap-1.5 sm:col-span-2">
            <LocationPickerMap position={pos} onChange={setPos} className="h-52 rounded-md border" />
          </div>
          <Field label={t('Notes')} className="sm:col-span-2">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} rows={2} />
          </Field>
          <div className="sm:col-span-2"><FormError message={save.error ? errorMessage(save.error) : null} /></div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={save.isPending || !name.trim()}
            onClick={() =>
              save.mutate(
                { name: name.trim(), contactName: contactName.trim() || null, mobile: mobile.trim() || null, email: email.trim() || null, address: address.trim() || null, lat: pos?.lat ?? null, lng: pos?.lng ?? null, radiusM: Number(radiusM) || 150, notes: notes.trim() || null },
                {
                  onSuccess: () => {
                    toast.success(t('Customer saved'));
                    onOpenChange(false);
                  },
                },
              )
            }
          >
            {save.isPending && <Spinner />}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const isOpenJob = (s: JobStatus) => JOB_ACTIVE.includes(s) || s === 'UNASSIGNED' || s === 'PENDING_APPROVAL';
export const useOpenCount = (jobs: JobDto[]) => useMemo(() => jobs.filter((j) => isOpenJob(j.status)).length, [jobs]);

function distText(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
}

/** "Make it recurring": the job is copied every week / month / quarter / half year / year (AMC, regular visits). */
function RecurringDialog({ job, onClose }: { job: JobDto | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [every, setEvery] = useState<JobPlanEvery>('MONTH');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const save = useJobsMutation((b: { every: JobPlanEvery; startDay: string; endDay: string | null }) => jobsApi.createPlan(job!.id, b));
  useEffect(() => {
    if (job) setStart(planOccurrence(job.day, every, 1));
  }, [job, every]);
  if (!job) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Make it recurring')}</DialogTitle>
          <DialogDescription>{t('A copy of this job, with the same customer, place, staff and time, is made {{days}} days before each date.', { days: 7 })}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Field label={t('How often')}>
            <Select value={every} onValueChange={(v) => setEvery(v as JobPlanEvery)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {JOB_PLAN_EVERY.map((e) => (
                  <SelectItem key={e} value={e}>
                    {t(JOB_PLAN_EVERY_LABELS[e])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t('First new visit')}>
            <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label={t('Until (optional, e.g. contract end)')}>
            <Input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={!start || save.isPending}
            onClick={() =>
              save.mutate(
                { every, startDay: start, endDay: end || null },
                { onSuccess: () => (toast.success(t('Recurring job saved. See Jobs → Recurring.')), onClose()), onError: (e) => toast.error(errorMessage(e)) },
              )
            }
          >
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
