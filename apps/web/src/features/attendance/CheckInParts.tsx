import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FACE_MATCH_ON, PLACE_PROOFS, type AttendanceRowDto, type AttendanceSettingsDto, type FaceAction, type IdentityCheck, type OffsiteCheckIn, type PlaceProof, type PunchVia } from '@veetracer/shared';
import { CheckIcon, ExpandIcon, PlusIcon, QrCodeIcon, ScanFaceIcon, Trash2Icon, UploadIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { named, useEntityOptions } from '@/features/masters/use-options';
import { api, errorMessage, fetchBlob } from '@/lib/api';

type Opt = { options: { value: string; label: string }[]; loading: boolean };

const PROOF_LABEL: Record<PlaceProof, { title: string; hint: string }> = {
  GPS: { title: 'GPS at the work site', hint: 'The phone is inside one of the work sites.' },
  WIFI: { title: 'Office Wi-Fi', hint: 'The phone is connected to the office Wi-Fi (Android).' },
  QR: { title: 'QR code at the office', hint: 'Staff scan the code on the office screen. It changes every 30 seconds.' },
};

/** Settings: identity check (fingerprint / face / both), what proves the work site, Check In away from it. */
export function CheckInSettings({ s, set, canEdit, branches }: { s: AttendanceSettingsDto; set: (p: Partial<AttendanceSettingsDto>) => void; canEdit: boolean; branches: Opt }) {
  const { t } = useTranslation();
  const [qrOpen, setQrOpen] = useState(false);
  const proofs = s.placeProof?.length ? s.placeProof : (['GPS'] as PlaceProof[]);
  const wifi = s.officeWifi ?? [];
  const face = s.identityCheck === 'FACE' || s.identityCheck === 'BOTH';
  const toggle = (p: PlaceProof, on: boolean) => {
    const next = on ? [...new Set([...proofs, p])] : proofs.filter((x) => x !== p);
    if (next.length) set({ placeProof: next });
  };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{t('Identity check at Check In')}</span>
          <span className="block text-xs text-muted-foreground">
            {t("Before Check In / Check Out the Tracker asks for the phone's fingerprint (or screen lock), a face check against the approved face, or both. Needs Tracker 1.10.0 or newer.")}
          </span>
        </span>
        <Select value={s.identityCheck ?? 'NONE'} onValueChange={(v) => set({ identityCheck: v as IdentityCheck })} disabled={!canEdit}>
          <SelectTrigger className="w-48" aria-label={t('Identity check at Check In')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="NONE">{t('None')}</SelectItem>
            <SelectItem value="FINGERPRINT">{t('Fingerprint')}</SelectItem>
            {FACE_MATCH_ON && <SelectItem value="FACE">{t('Face match')}</SelectItem>}
            {FACE_MATCH_ON && <SelectItem value="BOTH">{t('Fingerprint and face')}</SelectItem>}
          </SelectContent>
        </Select>
        {face && (
          <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t pt-3">
            <span className="min-w-0 flex-1 text-sm">
              {t('When the face does not match')}
              <span className="block text-xs text-muted-foreground">{t('Staff register their face once in the Tracker (3 photos); you approve it under Faces. Face data stays on our server and is deleted when you remove it.')}</span>
            </span>
            <Select value={s.faceAction ?? 'FLAG'} onValueChange={(v) => set({ faceAction: v as FaceAction })} disabled={!canEdit}>
              <SelectTrigger className="w-48" aria-label={t('When the face does not match')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="FLAG">{t('Accept and mark the day')}</SelectItem>
                <SelectItem value="BLOCK">{t('Refuse the Check In')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      <div className="space-y-3 rounded-md border p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{t('What proves the work site at Check In')}</span>
            <span className="block text-xs text-muted-foreground">{t('For Check In / Check Out buttons (Office mode). Any one ticked way is enough.')}</span>
          </span>
          {proofs.includes('QR') && (
            <Button size="sm" variant="outline" onClick={() => setQrOpen(true)}>
              <QrCodeIcon /> {t('Show the Check In QR')}
            </Button>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {PLACE_PROOFS.map((p) => (
            <label key={p} className="flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm">
              <Checkbox checked={proofs.includes(p)} onCheckedChange={(v) => toggle(p, v === true)} disabled={!canEdit || (proofs.length === 1 && proofs.includes(p))} className="mt-0.5" />
              <span>
                <span className="block font-medium">{t(PROOF_LABEL[p].title)}</span>
                <span className="block text-xs text-muted-foreground">{t(PROOF_LABEL[p].hint)}</span>
              </span>
            </label>
          ))}
        </div>
        {proofs.includes('WIFI') && (
          <div className="space-y-2">
            <div className="text-sm font-medium">{t('Office Wi-Fi names')}</div>
            {wifi.map((w, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Input className="w-56" value={w.name} maxLength={64} placeholder={t('Wi-Fi name')} aria-label={t('Wi-Fi name')} disabled={!canEdit} onChange={(e) => set({ officeWifi: wifi.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <Select value={w.branchId ?? '__any__'} onValueChange={(v) => set({ officeWifi: wifi.map((x, j) => (j === i ? { ...x, branchId: v === '__any__' ? null : v } : x)) })} disabled={!canEdit}>
                  <SelectTrigger className="w-48" aria-label={t('Branch')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__any__">{t('Any branch')}</SelectItem>
                    {branches.options.map((b) => (
                      <SelectItem key={b.value} value={b.value}>
                        {b.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {canEdit && (
                  <Button size="icon" variant="ghost" aria-label={t('Remove')} onClick={() => set({ officeWifi: wifi.filter((_, j) => j !== i) })}>
                    <Trash2Icon />
                  </Button>
                )}
              </div>
            ))}
            {canEdit && wifi.length < 20 && (
              <Button size="sm" variant="outline" onClick={() => set({ officeWifi: [...wifi, { name: '', branchId: null }] })}>
                <PlusIcon /> {t('Add Wi-Fi')}
              </Button>
            )}
            <p className="text-xs text-muted-foreground">{t('iPhones cannot report the Wi-Fi name to apps; they use GPS or the QR code.')}</p>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <span className="min-w-0 flex-1 text-sm">
            {t('Check In away from the work site')}
            <span className="block text-xs text-muted-foreground">{t('With approval, staff can send a Check In from elsewhere with a reason. It counts once you approve it on the day.')}</span>
          </span>
          <Select value={s.offsiteCheckIn ?? 'APPROVAL'} onValueChange={(v) => set({ offsiteCheckIn: v as OffsiteCheckIn })} disabled={!canEdit}>
            <SelectTrigger className="w-48" aria-label={t('Check In away from the work site')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="APPROVAL">{t('Send for approval')}</SelectItem>
              <SelectItem value="BLOCK">{t('Not allowed')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {qrOpen && <QrScreen branches={branches} onClose={() => setQrOpen(false)} />}
    </>
  );
}

/** The rotating Check In QR code for a screen or tablet at the office (keep this window open there). */
export function QrScreen({ branches, onClose }: { branches: Opt; onClose: () => void }) {
  const { t } = useTranslation();
  const [branchId, setBranchId] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const q = useQuery({
    queryKey: ['attendance-qr', branchId],
    queryFn: ({ signal }) => api.get<{ svg: string; expiresAt: string; branch: string | null; refreshMs: number }>('/attendance/qr', branchId ? { branchId } : undefined, signal),
    refetchInterval: (query) => query.state.data?.refreshMs ?? 10_000,
    refetchIntervalInBackground: true,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Check In QR code')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={branchId || '__any__'} onValueChange={(v) => setBranchId(v === '__any__' ? '' : v)}>
              <SelectTrigger className="w-56" aria-label={t('Branch')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__any__">{t('Any branch')}</SelectItem>
                {branches.options.map((b) => (
                  <SelectItem key={b.value} value={b.value}>
                    {b.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={() => void box.current?.requestFullscreen?.()}>
              <ExpandIcon /> {t('Full screen')}
            </Button>
          </div>
          <div ref={box} className="flex flex-col items-center justify-center gap-3 rounded-md bg-white p-6 text-center text-black">
            {q.data ? <div className="w-full max-w-sm [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: q.data.svg }} /> : <Skeleton className="aspect-square w-full max-w-sm" />}
            <div className="text-lg font-semibold">{t('Scan with VeeTrax Tracker to check in')}</div>
            <div className="text-sm">{q.data?.branch ?? t('Any branch')} · {t('changes every 30 seconds')}</div>
          </div>
          {q.isError && <p className="text-sm text-destructive">{errorMessage(q.error)}</p>}
          <p className="text-xs text-muted-foreground">{t('Keep this window open on a screen or tablet at the office entrance. A photo of the code stops working within 2 minutes.')}</p>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

const VIA: Record<PunchVia, string> = { GPS: 'GPS', WIFI: 'Office Wi-Fi', QR: 'QR code', OFFSITE: 'Away from site', FIELD: 'Field', WFH: 'Work from home', TOUR: 'On tour' };

function PunchPhoto({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['punch-photo', id], queryFn: async () => URL.createObjectURL(await fetchBlob(`/attendance/punches/${id}/photo`)), staleTime: Infinity });
  return q.data ? <img src={q.data} alt={t('Face at the press')} className="size-14 rounded object-cover" /> : <Skeleton className="size-14" />;
}

/** The day's Check In / Out presses: how each was accepted, the face result, off-site ones to approve. */
export function PunchList({ r, canEdit, onDone }: { r: AttendanceRowDto; canEdit: boolean; onDone: (row: AttendanceRowDto) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => api.post<AttendanceRowDto>(`/attendance/punches/${v.id}/decision`, { approve: v.approve }),
    onSuccess: (row) => {
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['attendance-sheet'] });
      onDone(row);
      toast.success(t('Saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!r.punches?.length) return null;
  const when = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-medium">{t('Check In / Check Out')}</h3>
      <ul className="divide-y rounded-md border text-sm">
        {r.punches.map((p, i) => (
          <li key={p.id ?? i} className="flex flex-wrap items-center gap-2 p-2">
            {p.id && p.hasPhoto && <PunchPhoto id={p.id} />}
            <span className="min-w-0 flex-1">
              <span className="font-medium">{p.kind === 'IN' ? t('Check In') : t('Check Out')}</span> <span className="tabular-nums">{when(p.at)}</span>
              {p.site && <span className="text-muted-foreground"> · {p.site}</span>}
              <span className="mt-0.5 flex flex-wrap gap-1">
                {p.via && <Badge variant="muted">{t(VIA[p.via])}</Badge>}
                {p.faceOk === true && <Badge variant="success">{t('Face matched')}</Badge>}
                {p.faceOk === false && <Badge variant="destructive">{p.faceScore == null ? t('No face check') : t('Face did not match')}</Badge>}
                {p.offsite === 'PENDING' && <Badge variant="warning">{t('Waiting for approval')}</Badge>}
                {p.offsite === 'APPROVED' && <Badge variant="success">{t('Approved')}</Badge>}
                {p.offsite === 'REJECTED' && <Badge variant="destructive">{t('Rejected: not counted')}</Badge>}
              </span>
              {p.note && <span className="mt-0.5 block text-xs text-muted-foreground">{t('Reason')}: {p.note}</span>}
            </span>
            {canEdit && p.id && p.offsite === 'PENDING' && (
              <span className="flex gap-1">
                <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: p.id!, approve: true })}>
                  <CheckIcon /> {t('Approve')}
                </Button>
                <Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate({ id: p.id!, approve: false })}>
                  <XIcon /> {t('Reject')}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface FaceProfileDto {
  id: string;
  objectId: string;
  name: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'REPLACED';
  source: 'SELF' | 'ADMIN';
  createdAt: string;
  decidedAt: string | null;
  note: string | null;
}

function FacePhoto({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['face-photo', id], queryFn: async () => URL.createObjectURL(await fetchBlob(`/attendance/faces/${id}/photo`)), staleTime: Infinity });
  return q.data ? <img src={q.data} alt={t('Registered face')} className="size-20 rounded-md object-cover" /> : <Skeleton className="size-20" />;
}

const FACE_STATUS: Record<FaceProfileDto['status'], { label: string; variant: 'warning' | 'success' | 'destructive' | 'muted' }> = {
  PENDING: { label: 'Waiting for approval', variant: 'warning' },
  APPROVED: { label: 'Approved', variant: 'success' },
  REJECTED: { label: 'Rejected', variant: 'destructive' },
  REPLACED: { label: 'Replaced', variant: 'muted' },
};

/** Faces tab: registrations to approve, approved faces, register a face for a person, delete a person's face data. */
export function FacesTab({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [status, setStatus] = useState<'PENDING' | 'ALL'>('PENDING');
  const [enrolFor, setEnrolFor] = useState('');
  const files = useRef<HTMLInputElement>(null);
  const staff = useEntityOptions<{ id: string; name: string }>('/objects', named, { params: { type: 'PERSON' } });
  const q = useQuery({ queryKey: ['attendance-faces', status], queryFn: ({ signal }) => api.get<FaceProfileDto[]>('/attendance/faces', { status }, signal) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['attendance-faces'] });
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => api.post(`/attendance/faces/${v.id}/decision`, { approve: v.approve }),
    onSuccess: () => {
      refresh();
      toast.success(t('Saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (objectId: string) => api.delete(`/attendance/faces/person/${objectId}`),
    onSuccess: () => {
      refresh();
      toast.success(t('Face data deleted'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const enrol = useMutation({
    mutationFn: (list: File[]) => {
      const form = new FormData();
      for (const f of list) form.append('photos', f);
      return api.upload(`/attendance/faces/person/${enrolFor}`, form);
    },
    onSuccess: () => {
      refresh();
      setEnrolFor('');
      toast.success(t('Face registered'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  useEffect(() => {
    if (files.current) files.current.value = '';
  }, [enrol.isSuccess]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={(v) => setStatus(v as 'PENDING' | 'ALL')}>
          <SelectTrigger className="w-48" aria-label={t('Show')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="PENDING">{t('Waiting for approval')}</SelectItem>
            <SelectItem value="ALL">{t('All faces')}</SelectItem>
          </SelectContent>
        </Select>
        {canEdit && (
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Select value={enrolFor || '__none__'} onValueChange={(v) => setEnrolFor(v === '__none__' ? '' : v)}>
              <SelectTrigger className="w-56" aria-label={t('Register a face for')}>
                <SelectValue placeholder={t('Register a face for…')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{t('Register a face for…')}</SelectItem>
                {staff.options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <input ref={files} type="file" accept="image/jpeg,image/png" multiple hidden onChange={(e) => e.target.files?.length && enrol.mutate([...e.target.files].slice(0, 5))} />
            <Button size="sm" variant="outline" disabled={!enrolFor || enrol.isPending} onClick={() => files.current?.click()}>
              <UploadIcon /> {t('Upload 3 photos')}
            </Button>
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('Photos: the face straight, then turned a little left and a little right, one person only, good light. A face you register here counts at once.')}</p>
      {q.isLoading ? (
        <Skeleton className="h-32" />
      ) : !q.data?.length ? (
        <EmptyState icon={ScanFaceIcon} title={status === 'PENDING' ? t('No faces waiting for approval') : t('No faces registered yet')} description={t('Staff register their face in the Tracker app when the company uses face match.')} />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {q.data.map((f) => (
            <li key={f.id} className="flex gap-3 rounded-md border p-3">
              <FacePhoto id={f.id} />
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <div className="truncate font-medium">{f.name}</div>
                <Badge variant={FACE_STATUS[f.status].variant}>{t(FACE_STATUS[f.status].label)}</Badge>
                <div className="text-xs text-muted-foreground">
                  {f.source === 'ADMIN' ? t('Registered by admin') : t('From the Tracker')} · {new Date(f.createdAt).toLocaleDateString()}
                </div>
                {canEdit && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {f.status === 'PENDING' && (
                      <>
                        <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: f.id, approve: true })}>
                          <CheckIcon /> {t('Approve')}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate({ id: f.id, approve: false })}>
                          <XIcon /> {t('Retake')}
                        </Button>
                      </>
                    )}
                    <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => window.confirm(t('Delete all face data of {{name}}?', { name: f.name })) && remove.mutate(f.objectId)}>
                      <Trash2Icon /> {t('Delete')}
                    </Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
