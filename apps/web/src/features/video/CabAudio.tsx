import type { VideoTalkDto, VideoTalkMode } from '@veetracer/shared';
import { EarIcon, MicIcon, SquareIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { api } from '@/lib/api';
import { MicCapture, PcmPlayer, toBase64 } from './talk-audio';
import { channelLabel } from './VideoPanel';
import { videoErrorText } from './VideoPlayer';

type Phase = 'idle' | 'starting' | 'on';

/**
 * Cab audio for JT/T 1078 dashcams: Listen (hear the cab) or Talk (two-way: hear the cab and speak through the dashcam
 * speaker from this computer's microphone). The session ends when the user stops or leaves the page.
 * With several cameras the user picks which one's microphone / speaker to use (channel 1 by default): on some
 * 2-camera dashcams the audio sits with the driver camera.
 */
export function CabAudio({ objectId, channels = [] }: { objectId: string; channels?: number[] }) {
  const { t } = useTranslation();
  const [channel, setChannel] = useState(1);
  const [phase, setPhase] = useState<Phase>('idle');
  const [mode, setMode] = useState<VideoTalkMode | null>(null);
  const [heard, setHeard] = useState(false);
  const live = useRef<{ session: VideoTalkDto; abort: AbortController; player: PcmPlayer; mic: MicCapture | null } | null>(null);

  const stop = () => {
    const cur = live.current;
    live.current = null;
    setPhase('idle');
    setMode(null);
    setHeard(false);
    if (!cur) return;
    cur.abort.abort();
    cur.mic?.stop();
    cur.player.close();
    // Give the proxy a moment to drop the listener, then end the session on the dashcam.
    setTimeout(() => void api.delete(`/video/sessions/${cur.session.sessionId}`).catch(() => undefined), 300);
  };

  useEffect(() => stop, []);

  const start = async (m: VideoTalkMode) => {
    if (phase !== 'idle') return;
    setPhase('starting');
    setMode(m);
    let mic: MicCapture | null = null;
    // The audio output is created and started here, inside the click, before any await (browsers keep an AudioContext
    // made later "suspended": the cab audio arrives but plays silent).
    const player = new PcmPlayer();
    void player.resume();
    try {
      const session = await api.post<VideoTalkDto>(`/video/${objectId}/talk`, { mode: m, channel });
      const abort = new AbortController();
      if (m === 'talk' && session.sendUrl) {
        const sendUrl = new URL(session.sendUrl, window.location.origin).toString();
        let warned = false;
        mic = new MicCapture((pcm) => {
          void fetch(sendUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pcm: toBase64(pcm) }), signal: abort.signal })
            .then(async (r) => {
              if (r.ok || warned) return;
              warned = true;
              const body = (await r.json().catch(() => null)) as { message?: string } | null;
              toast.error(body?.message ?? t('The dashcam did not take the audio'));
            })
            .catch(() => undefined);
        });
        await mic.start();
      }
      live.current = { session, abort, player, mic };
      setPhase('on');
      const res = await fetch(new URL(session.listenUrl, window.location.origin).toString(), { signal: abort.signal });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? t('No audio from the dashcam'));
      }
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value?.length) {
          player.push(value);
          setHeard(true);
        }
      }
      if (live.current?.session.sessionId === session.sessionId) {
        toast.info(t('The dashcam ended the audio session'));
        stop();
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      mic?.stop();
      if (live.current?.player !== player) player.close();
      const msg = (e as Error).name === 'NotAllowedError' ? t('Allow the microphone in your browser to talk to the driver') : videoErrorText(t, e);
      toast.error(msg);
      stop();
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border p-2">
      <span className="text-sm font-medium">{t('Cab audio')}</span>
      {phase === 'idle' ? (
        <>
          {channels.length > 1 && (
            <Select value={String(channel)} onValueChange={(v) => setChannel(Number(v))}>
              <SelectTrigger className="h-8 w-40" aria-label={t('Audio from camera')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {channels.map((ch) => (
                  <SelectItem key={ch} value={String(ch)}>
                    {channelLabel(t, ch, channels.length)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button size="sm" variant="outline" onClick={() => void start('listen')} title={t('Hear the sound inside the vehicle')}>
            <EarIcon /> {t('Listen')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void start('talk')} title={t('Two-way talk: hear the cab and speak to the driver through the dashcam speaker')}>
            <MicIcon /> {t('Talk to driver')}
          </Button>
        </>
      ) : (
        <>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {phase === 'starting' || !heard ? <Spinner /> : <span className="size-2 animate-pulse rounded-full bg-destructive" aria-hidden />}
            {phase === 'starting'
              ? t('Connecting to the dashcam…')
              : mode === 'talk'
                ? heard
                  ? t('Talking: speak into your microphone')
                  : t('Talk open, waiting for the dashcam audio…')
                : heard
                  ? t('Listening to the cab')
                  : t('Waiting for the dashcam audio…')}
          </span>
          <Button size="sm" variant="outline" onClick={stop}>
            <SquareIcon /> {t('Stop')}
          </Button>
        </>
      )}
      <p className="basis-full text-xs text-muted-foreground">{t('Needs a dashcam with a microphone and speaker. Uses the dashcam SIM data. Every listen and talk is recorded in the audit log.')}</p>
    </div>
  );
}
