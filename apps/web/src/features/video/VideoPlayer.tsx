import type { VideoSessionDto, VideoSessionStatusDto } from '@veetracer/shared';
import type { TFunction } from 'i18next';
import { AlertTriangleIcon, RotateCcwIcon, XIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api, ApiError, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { panBy, ZOOM_MAX, ZOOM_RESET, zoomAt, zoomTransform, type ZoomView } from './video-zoom';

type Phase = 'starting' | 'connecting' | 'playing' | 'buffering' | 'error' | 'ended';

/** Translated text for the API's video error codes (the server message is the fallback). */
export function videoErrorText(t: TFunction, err: unknown): string {
  const code = err instanceof ApiError ? err.code : null;
  switch (code) {
    case 'DEVICE_OFFLINE':
      return t('The dashcam is offline. Video needs the device to be connected.');
    case 'NOT_DASHCAM':
      return t('This vehicle has no dashcam with video.');
    case 'STREAM_LIMIT':
      return t('Too many videos are playing right now. Close another video and try again.');
    case 'CODEC_UNSUPPORTED':
      return t('This camera sends H.265 video, which the browser cannot play. Set the dashcam to H.264.');
    case 'DEVICE_TIMEOUT':
      return t('The dashcam did not answer. Check that it is online and try again.');
    case 'DEVICE_REFUSED':
      return err instanceof ApiError && err.message ? err.message : t('The dashcam refused the request.');
    case 'VIDEO_DISABLED':
      return t('Video is not enabled on the server.');
    default:
      return errorMessage(err);
  }
}

/**
 * One live player: HTTP-FLV (mpegts.js over MSE) for JT/T 1078 dashcams, HLS (hls.js / native) for RTMP cameras.
 * `start` opens (or joins) a session; leaving the page or pressing stop destroys the player and tells the API the
 * viewer left.
 */
export function VideoPlayer({
  start,
  label,
  onClose,
  onSession,
  onVideo,
  kind = 'live',
  className,
}: {
  start: () => Promise<VideoSessionDto>;
  label: string;
  onClose?: () => void;
  /** The session once started (transport, stream end time for RTMP cameras). */
  onSession?: (s: VideoSessionDto) => void;
  /** The <video> element (recording controls drive it: pause, seek, speed, sound, frame grab). */
  onVideo?: (el: HTMLVideoElement | null) => void;
  /** `playback` shows REC instead of LIVE. */
  kind?: 'live' | 'playback';
  className?: string;
}) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ZoomView>(ZOOM_RESET);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [phase, setPhase] = useState<Phase>('starting');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const startRef = useRef(start);
  startRef.current = start;
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;
  const onVideoRef = useRef(onVideo);
  onVideoRef.current = onVideo;
  useEffect(() => {
    onVideoRef.current?.(videoRef.current);
    return () => onVideoRef.current?.(null);
  }, []);

  // Digital zoom: the wheel zooms at the pointer (a native listener: React's wheel handler cannot preventDefault).
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      if (!videoRef.current?.videoWidth) return;
      e.preventDefault();
      const r = box.getBoundingClientRect();
      const fx = (e.clientX - r.left) / r.width - 0.5;
      const fy = (e.clientY - r.top) / r.height - 0.5;
      setView((v) => zoomAt(v, v.z * (e.deltaY < 0 ? 1.25 : 0.8), fx, fy));
    };
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setView(ZOOM_RESET);
    let player: { destroy(): void; unload(): void; detachMediaElement(): void } | null = null;
    let sessionId: string | null = null;
    const video = videoRef.current;
    const fail = (message: string) => {
      if (cancelled) return;
      setError(message);
      setPhase('error');
    };
    setPhase('starting');
    setError(null);

    void (async () => {
      let session: VideoSessionDto;
      try {
        session = await startRef.current();
      } catch (err) {
        fail(videoErrorText(t, err));
        return;
      }
      // Unmounted meanwhile: no viewer ever connected, so the server's idle timeout (30 s) closes it — an immediate
      // leave could close a stream another tile just joined.
      if (cancelled || !video) return;
      sessionId = session.sessionId;
      onSessionRef.current?.(session);
      setPhase('connecting');
      const url = new URL(session.url, window.location.origin).toString();

      // RTMP cameras (Jimi) come as HLS: hls.js over MSE, or the browser's own HLS (Safari / iPhone).
      if (/\.m3u8(\?|$)/.test(session.url)) {
        const { default: Hls } = await import('hls.js');
        if (cancelled) return;
        if (Hls.isSupported()) {
          const hls = new Hls({ liveSyncDurationCount: 2, lowLatencyMode: false });
          player = { destroy: () => hls.destroy(), unload: () => hls.stopLoad(), detachMediaElement: () => hls.detachMedia() };
          hls.on(Hls.Events.ERROR, (_e, data) => {
            if (data.fatal) fail(t('The video connection was lost.'));
          });
          hls.loadSource(url);
          hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = url;
          player = { destroy: () => video.removeAttribute('src'), unload: () => video.pause(), detachMediaElement: () => video.load() };
        } else {
          fail(t('This browser cannot play live video. Use Chrome, Edge or Firefox on a computer or Android.'));
          return;
        }
        void Promise.resolve(video.play()).catch(() => undefined);
        return;
      }

      const { default: mpegts } = await import('mpegts.js');
      if (cancelled) return;
      if (!mpegts.isSupported() || !mpegts.getFeatureList().mseLivePlayback) {
        fail(t('This browser cannot play live video. Use Chrome, Edge or Firefox on a computer or Android.'));
        return;
      }
      const p = mpegts.createPlayer(
        { type: 'flv', isLive: true, url, hasAudio: false, hasVideo: true },
        { enableStashBuffer: false, liveBufferLatencyChasing: true, liveBufferLatencyMaxLatency: 3, liveBufferLatencyMinRemain: 0.5, lazyLoad: false },
      );
      player = p;
      p.on(mpegts.Events.ERROR, () => {
        // Ask why (H.265 or the stream ended) for a precise message.
        api
          .get<VideoSessionStatusDto>(`/video/sessions/${session.sessionId}`)
          .then((s) =>
            fail(
              s.codec === 'h265'
                ? videoErrorText(t, new ApiError(415, [], 'CODEC_UNSUPPORTED'))
                : s.state === 'closed'
                  ? t('The video stream ended.')
                  : t('The video connection was lost.'),
            ),
          )
          .catch(() => fail(t('The video connection was lost.')));
      });
      p.on(mpegts.Events.LOADING_COMPLETE, () => !cancelled && setPhase('ended'));
      p.attachMediaElement(video);
      p.load();
      void Promise.resolve(p.play()).catch(() => undefined);
    })();

    const onPlaying = () => setPhase('playing');
    const onWaiting = () => setPhase((ph) => (ph === 'playing' ? 'buffering' : ph));
    video?.addEventListener('playing', onPlaying);
    video?.addEventListener('waiting', onWaiting);
    return () => {
      cancelled = true;
      video?.removeEventListener('playing', onPlaying);
      video?.removeEventListener('waiting', onWaiting);
      if (player) {
        try {
          player.unload();
          player.detachMediaElement();
          player.destroy();
        } catch {
          // already torn down
        }
      }
      // Leave after the player closed its connection, so the gateway sees no viewers left.
      if (sessionId && player) {
        const id = sessionId;
        setTimeout(() => void api.delete(`/video/sessions/${id}`).catch(() => undefined), 300);
      }
    };
  }, [attempt, t]);

  const overlay =
    phase === 'starting'
      ? kind === 'playback'
        ? t('Asking the dashcam to play the recording…')
        : t('Asking the dashcam to start video…')
      : phase === 'connecting'
        ? t('Connecting…')
        : phase === 'buffering'
          ? t('Buffering…')
          : null;

  return (
    <div
      ref={boxRef}
      className={cn('relative overflow-hidden rounded-lg bg-black', view.z > 1 && 'cursor-grab touch-none active:cursor-grabbing', className)}
      onDoubleClick={(e) => {
        if (!videoRef.current?.videoWidth) return;
        const r = e.currentTarget.getBoundingClientRect();
        setView((v) => (v.z > 1 ? ZOOM_RESET : zoomAt(v, 2, (e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5)));
      }}
      onPointerDown={(e) => {
        if (view.z === 1 || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const r = e.currentTarget.getBoundingClientRect();
        setView((v) => panBy(v, (e.clientX - d.x) / r.width, (e.clientY - d.y) / r.height));
        drag.current = { ...d, x: e.clientX, y: e.clientY };
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      {/* Zoomed: no native controls (they would be scaled and catch the drag); +/- and reset are below. */}
      <video
        ref={videoRef}
        className="aspect-video w-full origin-center bg-black object-contain"
        style={{ transform: zoomTransform(view) }}
        muted
        playsInline
        controls={phase === 'playing' && view.z === 1}
        aria-label={label}
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-black/70 to-transparent px-2 py-1.5 text-xs text-white">
        <span className="truncate font-medium">{label}</span>
        {phase === 'playing' &&
          (kind === 'playback' ? (
            <span className="rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide">REC</span>
          ) : (
            <span className="rounded bg-destructive px-1.5 py-0.5 text-[10px] font-semibold tracking-wide">LIVE</span>
          ))}
      </div>
      {(phase === 'playing' || phase === 'buffering') && (
        <div className={cn('absolute left-1 flex items-center gap-0.5 rounded-md bg-black/50 text-white', view.z === 1 ? 'top-8' : 'bottom-1')}>
          <Button size="icon-sm" variant="ghost" className="text-white hover:bg-white/20 hover:text-white" onClick={() => setView((v) => zoomAt(v, v.z * 1.5))} disabled={view.z >= ZOOM_MAX} aria-label={t('Zoom in')} title={t('Zoom in (or mouse wheel / double-click)')}>
            <ZoomInIcon />
          </Button>
          {view.z > 1 && (
            <>
              <Button size="icon-sm" variant="ghost" className="text-white hover:bg-white/20 hover:text-white" onClick={() => setView((v) => zoomAt(v, v.z / 1.5))} aria-label={t('Zoom out')}>
                <ZoomOutIcon />
              </Button>
              <button type="button" className="px-1.5 text-xs tabular-nums hover:underline" onClick={() => setView(ZOOM_RESET)} title={t('Back to normal size')}>
                {view.z.toFixed(1)}×
              </button>
            </>
          )}
        </div>
      )}
      {onClose && (
        <Button
          size="icon-sm"
          variant="ghost"
          className="absolute right-1 bottom-1 text-white hover:bg-white/20 hover:text-white"
          onClick={onClose}
          aria-label={t('Stop video')}
        >
          <XIcon />
        </Button>
      )}
      {overlay && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-white/90" role="status">
          <Spinner />
          {overlay}
        </div>
      )}
      {phase === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 p-4 text-center text-sm text-white" role="alert">
          <AlertTriangleIcon className="size-6 text-amber-400" />
          <p className="max-w-xs">{error}</p>
          <Button size="sm" variant="secondary" onClick={() => setAttempt((a) => a + 1)}>
            <RotateCcwIcon /> {t('Try again')}
          </Button>
        </div>
      )}
      {phase === 'ended' && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-sm text-white" role="status">
          {t('The video stream ended.')}
        </div>
      )}
    </div>
  );
}
