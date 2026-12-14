import type { LocalAudioTrack } from 'livekit-client';
import { useEffect, useState } from 'react';

import { Button } from '@/shared/ui/button';

type Microphone = Pick<
  LocalAudioTrack,
  'getSenderStats' | 'restartTrack' | 'isMuted' | 'isUpstreamPaused'
>;

/** Активная дорожка может не отправить ни одного пакета после обновления вкладки. */
export function MicTransmissionNotice({ track }: { track: Microphone }) {
  const [phase, setPhase] = useState<'checking' | 'silent' | 'starting' | 'failed' | 'hidden'>(
    'checking',
  );

  useEffect(() => {
    if (phase !== 'checking' && phase !== 'silent') return;
    let cancelled = false;
    let zeros = 0;
    let timer: number;
    async function check() {
      if (track.isMuted || track.isUpstreamPaused) return;
      const stats = await track.getSenderStats().catch(() => undefined);
      if (cancelled || track.isMuted || track.isUpstreamPaused) return;
      // Обычная тишина не повод тревожить пользователя. Нужны два замера с нулём пакетов с начала публикации.
      if (stats?.packetsSent !== 0) {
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
        {phase === 'failed'
          ? 'Проверьте доступ к микрофону и выбранное устройство.'
          : 'Микрофон включён, но звук не передаётся.'}
      </span>
      <Button
        variant="room"
        size="sm"
        disabled={phase === 'starting'}
        onClick={() => void restart()}
      >
        {phase === 'starting' ? 'Подключаем…' : 'Перезапустить микрофон'}
      </Button>
      <Button variant="room" size="sm" onClick={() => setPhase('hidden')}>
        Скрыть
      </Button>
    </div>
  );
}
