import { useQuery } from '@tanstack/react-query';
import type { JobDto, JobsNeedActionDto, JobStaffDto } from '@veetracer/shared';
import { AlertTriangleIcon, ClockIcon, UserPlusIcon, XCircleIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { JOBS_KEY, useJobsMutation, useJobStaff } from './api';
import { windowText } from './JobDialogs';

export function useNeedsAction() {
  return useQuery({ queryKey: [JOBS_KEY, 'needs-action'], queryFn: ({ signal }) => api.get<JobsNeedActionDto>('/jobs/needs-action', undefined, signal), refetchInterval: 60_000 });
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Staff list for assigning, nearest first when a place is known: distance and time to reach, free / on a job,
 * how many jobs are left today; people on leave and phones with no recent location go last.
 */
export function StaffPicker({ near, value, onChange }: { near: { lat: number; lng: number } | null; value: string | null; onChange: (id: string) => void }) {
  const { t } = useTranslation();
  const staff = useJobStaff(near);
  const [q, setQ] = useState('');
  if (staff.isLoading) return <Skeleton className="h-40" />;
  const list = (staff.data ?? []).filter((s) => !q.trim() || s.name.toLowerCase().includes(q.trim().toLowerCase()));
  const line = (s: JobStaffDto) =>
    [
      s.distanceKm != null ? t('{{km}} km away', { km: s.distanceKm.toFixed(1) }) : null,
      s.etaMin != null ? t('about {{n}} min', { n: s.etaMin }) : null,
      s.busyNow ? t('on a job now') : t('free'),
      t('{{n}} jobs left today', { n: s.openToday }),
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <div className="space-y-2">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search staff')} />
      <div className="max-h-72 space-y-1 overflow-y-auto">
        {list.map((s, i) => (
          <button
            key={s.objectId}
            type="button"
            onClick={() => onChange(s.objectId)}
            className={cn('flex w-full items-start gap-3 rounded-md border p-2 text-left text-sm hover:bg-muted', value === s.objectId && 'border-primary bg-primary/5', (s.onLeave || s.stale) && 'opacity-60')}
          >
            <span className={cn('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold', near && i === 0 && !s.onLeave ? 'bg-primary text-primary-foreground' : 'bg-muted')}>{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-1.5 font-medium">
                {s.name}
                {s.suggested && <Badge variant="success">{t('Suggested')}</Badge>}
                {s.onLeave && <Badge variant="muted">{t('On leave')}</Badge>}
                {s.stale && !s.onLeave && <Badge variant="muted">{t('No recent location')}</Badge>}
              </span>
              <span className="block text-xs text-muted-foreground">{line(s)}</span>
            </span>
          </button>
        ))}
        {list.length === 0 && <p className="p-2 text-sm text-muted-foreground">{t('No staff found')}</p>}
      </div>
    </div>
  );
}

/** Give a not-done job to someone again (a new job for the chosen day), nearest staff first. */
function FollowUpDialog({ job, today, onClose }: { job: JobDto | null; today: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [day, setDay] = useState(today);
  const [who, setWho] = useState<string | null>(null);
  const go = useJobsMutation((b: { id: string; assigneeId: string | null; day: string }) => api.post(`/jobs/${b.id}/follow-up`, { assigneeId: b.assigneeId, day: b.day }));
  useEffect(() => {
    if (job) {
      setDay(job.retryDay && job.retryDay >= today ? job.retryDay : addDays(today, 1));
      setWho(job.assigneeId);
    }
  }, [job, today]);
  if (!job) return null;
  const near = job.lat !== null && job.lng !== null ? { lat: job.lat, lng: job.lng } : null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Visit again: {{name}}', { name: job.customerName ?? job.title })}</DialogTitle>
          <DialogDescription>{t('A new job with the same customer, place and details is made for the day you choose. The old one is marked as followed up.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {job.closeReason && <p className="rounded-md bg-destructive-soft p-2 text-sm text-destructive-fg">{job.closeReason}</p>}
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('Day')}</span>
            <Input type="date" value={day} min={today} onChange={(e) => setDay(e.target.value)} className="w-48" />
          </label>
          <div className="space-y-1">
            <span className="text-sm font-medium">{t('Give it to')}</span>
            <StaffPicker near={near} value={who} onChange={setWho} />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={go.isPending || !day}
            onClick={() =>
              go.mutate(
                { id: job.id, assigneeId: who, day },
                {
                  onSuccess: () => {
                    toast.success(t('New job made'));
                    onClose();
                  },
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            {go.isPending && <Spinner />}
            {who ? t('Assign') : t('Make job (assign later)')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Needs action: jobs that could not be completed (with the reason and the day the customer asked for), jobs with
 * nobody assigned, and jobs not started on time. One click to give a job to the nearest free person.
 */
export function NeedsActionTab({ today, onOpen, onAssign }: { today: string; onOpen: (id: string) => void; onAssign: (job: JobDto) => void }) {
  const { t } = useTranslation();
  const q = useNeedsAction();
  const [follow, setFollow] = useState<JobDto | null>(null);
  const done = useJobsMutation((id: string) => api.post(`/jobs/${id}/follow-up/done`, {}));
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.isError) return <p className="text-sm text-destructive">{errorMessage(q.error)}</p>;
  const d = q.data!;
  if (!d.failed.length && !d.unassigned.length && !d.late.length) return <EmptyState icon={AlertTriangleIcon} title={t('Nothing needs action')} description={t('Jobs that could not be done, jobs with nobody assigned and late starts show here.')} />;
  const row = (j: JobDto, kind: 'failed' | 'unassigned' | 'late') => (
    <div key={j.id} className="flex flex-wrap items-start gap-3 border-t p-3 first:border-t-0">
      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(j.id)}>
        <div className="font-medium">
          {j.customerName ?? j.title} <span className="text-muted-foreground">· {j.number}</span>
        </div>
        <div className="text-xs text-muted-foreground">
          {[j.day, windowText(j, t('Any time')), j.typeName, j.assigneeName].filter(Boolean).join(' · ')}
        </div>
        {kind === 'failed' && j.closeReason && <div className="mt-1 text-sm text-destructive-fg">{j.closeReason}</div>}
        {kind === 'failed' && j.retryDay && <div className="text-sm">{t('Customer asked for {{day}}', { day: j.retryDay })}</div>}
      </button>
      <div className="flex gap-2">
        {kind === 'failed' ? (
          <>
            <Button size="sm" onClick={() => setFollow(j)}>
              <UserPlusIcon /> {t('Visit again')}
            </Button>
            <Button size="sm" variant="ghost" disabled={done.isPending} onClick={() => done.mutate(j.id, { onSuccess: () => toast.success(t('Closed')), onError: (e) => toast.error(errorMessage(e)) })}>
              {t('No visit needed')}
            </Button>
          </>
        ) : (
          <Button size="sm" variant={kind === 'unassigned' ? 'default' : 'outline'} onClick={() => onAssign(j)}>
            <UserPlusIcon /> {kind === 'unassigned' ? t('Assign') : t('Reassign')}
          </Button>
        )}
      </div>
    </div>
  );
  const section = (title: string, Icon: typeof ClockIcon, items: JobDto[], kind: 'failed' | 'unassigned' | 'late', tone: 'destructive' | 'warning' | 'info') =>
    items.length ? (
      <Card className="p-0">
        <div className="flex items-center gap-2 border-b px-3 py-2 font-semibold">
          <Icon className="size-4" /> {title} <Badge variant={tone}>{items.length}</Badge>
        </div>
        {items.map((j) => row(j, kind))}
      </Card>
    ) : null;
  return (
    <div className="space-y-3">
      {section(t('Could not be completed'), XCircleIcon, d.failed, 'failed', 'destructive')}
      {section(t('Nobody assigned'), UserPlusIcon, d.unassigned, 'unassigned', 'warning')}
      {section(t('Not started on time'), ClockIcon, d.late, 'late', 'info')}
      <FollowUpDialog job={follow} today={today} onClose={() => setFollow(null)} />
    </div>
  );
}

/** Assign one job (from Needs action) or many ticked jobs to one person, nearest to the first job first. */
export function AssignDialog({ jobs, onClose, allowDay }: { jobs: JobDto[]; onClose: () => void; allowDay: boolean }) {
  const { t } = useTranslation();
  const [who, setWho] = useState<string | null>(null);
  const [day, setDay] = useState('');
  const many = useJobsMutation((b: { ids: string[]; assigneeId: string; day?: string | null }) => api.post<{ assigned: number; skipped: number }>('/jobs/assign-many', b));
  useEffect(() => {
    setWho(null);
    setDay('');
  }, [jobs]);
  if (!jobs.length) return null;
  const first = jobs.find((j) => j.lat !== null && j.lng !== null);
  const near = first ? { lat: first.lat!, lng: first.lng! } : null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{jobs.length === 1 ? t('Assign {{name}}', { name: jobs[0].customerName ?? jobs[0].title }) : t('Assign {{n}} jobs', { n: jobs.length })}</DialogTitle>
          <DialogDescription>{near ? t('Nearest staff to the job first, using their live location.') : t('This job has no map pin, so staff are not sorted by distance.')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <StaffPicker near={near} value={who} onChange={setWho} />
          {allowDay && (
            <label className="block space-y-1">
              <span className="text-sm font-medium">{t('Move to day (optional)')}</span>
              <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} className="w-48" />
            </label>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={!who || many.isPending}
            onClick={() =>
              who &&
              many.mutate(
                { ids: jobs.map((j) => j.id), assigneeId: who, day: day || null },
                {
                  onSuccess: (r) => {
                    toast.success(t('{{n}} assigned', { n: r.assigned }) + (r.skipped ? ` · ${t('{{n}} skipped (already started or closed)', { n: r.skipped })}` : ''));
                    onClose();
                  },
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            {many.isPending && <Spinner />}
            {t('Assign')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
