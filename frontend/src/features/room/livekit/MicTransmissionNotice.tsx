import { type LocalAudioTrack, TrackEvent } from 'livekit-client';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/shared/ui/button';

type Microphone = Pick<
  LocalAudioTrack,
  'getSenderStats' | 'restartTrack' | 'isMuted' | 'isUpstreamPaused'
> & {
  mediaStreamTrack: Pick<MediaStreamTrack, 'id' | 'muted'>;
  on(event: MicEvent, listener: () => void): void;
  off(event: MicEvent, listener: () => void): void;
};

const micEvents = [
  TrackEvent.UpstreamPaused,
  TrackEvent.UpstreamResumed,
  TrackEvent.Restarted,
] as const;
type MicEvent = (typeof micEvents)[number];

function captureState(track: Microphone) {
  if (track.isMuted) return null;
  if (!track.isUpstreamPaused) return track.mediaStreamTrack;
  // LiveKit приостанавливает отправку после длительного события mute от браузера.
  return track.mediaStreamTrack.muted ? 'blocked' : null;
}

/** Активная дорожка может не отправить ни одного пакета после обновления вкладки. */
export function MicTransmissionNotice({ track }: { track: Microphone }) {
  const subscribe = useCallback(
    (notify: () => void) => {
      for (const event of micEvents) track.on(event, notify);
      return () => {
        for (const event of micEvents) track.off(event, notify);
      };
    },
    [track],
  );
  const capture = useSyncExternalStore(subscribe, () => captureState(track));
  if (!capture) return null;
  if (capture === 'blocked') return <TransmissionStatus key="blocked" track={track} blocked />;
  return <TransmissionStatus key={capture.id} track={track} />;
}

function TransmissionStatus({ track, blocked = false }: { track: Microphone; blocked?: boolean }) {
  const [phase, setPhase] = useState<
    'checking' | 'silent' | 'starting' | 'failed' | 'hidden' | 'blocked'
  >(blocked ? 'blocked' : 'checking');

  useEffect(() => {
    if (phase !== 'checking' && phase !== 'silent') return;
    let cancelled = false;
    let zeros = 0;
    let missing = 0;
    let timer: number;
    async function check() {
      if (track.isMuted || track.isUpstreamPaused) return;
      const stats = await track.getSenderStats().catch(() => undefined);
      if (cancelled || track.isMuted || track.isUpstreamPaused) return;
      // Обычная тишина не повод тревожить пользователя. Нужны два замера с нулём пакетов с начала публикации.
      // После замены устройства статистика может появиться с задержкой.
      if (stats?.packetsSent == null) {
        zeros = 0;
        if (++missing < 3) timer = window.setTimeout(check, 3000);
        else if (phase === 'silent') setPhase('hidden');
        return;
      }
      missing = 0;
      if (stats.packetsSent !== 0) {
        if (phase === 'silent') setPhase('hidden');
        return;
      }
      if (phase === 'checking' && ++zeros === 2) {
        setPhase('silent');
        return;
      }
      timer = window.setTimeout(check, 3000);
    }
    timer = window.setTimeout(check, phase === 'checking' ? 5000 : 3000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [track, phase]);

  if (phase === 'checking' || phase === 'hidden') return null;
  async function restart() {
    if (track.isMuted || track.isUpstreamPaused) return;
    setPhase('starting');
    try {
      await track.restartTrack();
      setPhase('checking');
    } catch {
      setPhase('failed');
    }
  }
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 bg-room-surface px-4 py-2 text-sm text-room-foreground"
    >
      <span className="min-w-40 flex-1">
        {phase === 'blocked'
          ? 'Браузер приостановил микрофон. Проверьте, не использует ли его другая вкладка или приложение.'
          : phase === 'failed'
            ? 'Проверьте доступ к микрофону и выбранное устройство.'
            : 'Микрофон включён, но звук не передаётся.'}
      </span>
      {!blocked && (
        <Button
          variant="room"
          size="sm"
          disabled={phase === 'starting'}
          onClick={() => void restart()}
        >
          {phase === 'starting' ? 'Подключаем…' : 'Перезапустить микрофон'}
        </Button>
      )}
      <Button variant="room" size="sm" onClick={() => setPhase('hidden')}>
        Скрыть
      </Button>
    </div>
  );
}
