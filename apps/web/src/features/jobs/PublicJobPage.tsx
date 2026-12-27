import { StarIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface PublicJob {
  company: string;
  number: string;
  title: string;
  status: string;
  statusLabel: string;
  staff: string | null;
  completedAt: string | null;
  rating: number | null;
}

/** Customer page from the "job completed" message: what was done, and a 1–5 star rating. No login. */
export function PublicJobPage() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const [job, setJob] = useState<PublicJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stars, setStars] = useState(0);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch(`/api/public/jobs/${encodeURIComponent(token)}`, { headers: { Accept: 'application/json' } })
      .then(async (r) => (r.ok ? setJob((await r.json()) as PublicJob) : setError(((await r.json().catch(() => null)) as { message?: string } | null)?.message ?? t('This link is not available.'))))
      .catch(() => setError(t('This link is not available.')));
  }, [token, t]);

  const send = async () => {
    setSending(true);
    try {
      const r = await fetch(`/api/public/jobs/${encodeURIComponent(token)}/rate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rating: stars, note: note.trim() || undefined }) });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { message?: string } | null)?.message ?? t('Could not send. Try again.'));
      setDone(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted p-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6 shadow-sm">
        <Logo className="h-7" />
        {error && !job ? (
          <p className="text-sm text-muted-foreground">{error}</p>
        ) : !job ? (
          <p className="text-sm text-muted-foreground">{t('Loading…')}</p>
        ) : (
          <>
            <div>
              <p className="text-sm text-muted-foreground">{job.company}</p>
              <h1 className="text-xl font-semibold">{job.title}</h1>
              <p className="text-sm text-muted-foreground">
                {job.number} · {t(job.statusLabel)}
                {job.staff ? ` · ${job.staff}` : ''}
              </p>
            </div>
            {job.status === 'COMPLETED' && (
              <a href={`/api/public/jobs/${encodeURIComponent(token)}/report.pdf`} target="_blank" rel="noreferrer" className="inline-flex w-full items-center justify-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-accent">
                {t('Download service report (PDF)')}
              </a>
            )}
            {job.status !== 'COMPLETED' ? (
              <p className="text-sm">{t('You can rate the visit once the job is completed.')}</p>
            ) : job.rating || done ? (
              <p className="text-sm font-medium">{t('Thank you for your rating!')}</p>
            ) : (
              <div className="space-y-3">
                <p className="text-sm font-medium">{t('How was the visit?')}</p>
                <div className="flex gap-1" role="radiogroup" aria-label={t('Rating')}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={t('{{n}} stars', { n })} onClick={() => setStars(n)} className="rounded p-1 focus-visible:ring-2 focus-visible:ring-ring">
                      <StarIcon className={cn('size-9', n <= stars ? 'fill-warning text-warning' : 'text-muted-foreground')} />
                    </button>
                  ))}
                </div>
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} placeholder={t('Anything to add? (optional)')} />
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button className="w-full" disabled={!stars || sending} onClick={send}>
                  {t('Send rating')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
