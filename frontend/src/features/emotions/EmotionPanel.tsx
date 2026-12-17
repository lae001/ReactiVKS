import { Flag } from 'lucide-react';
import { useState } from 'react';

import type { SnapshotParticipant } from '@/shared/api/types';
import { formatDuration } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';

import { EmotionIndicator, ProbabilityBar } from './EmotionIndicator';
import { EmotionSummary } from './EmotionSummary';

/** Панель демонстрационной комнаты. Для потока WebSocket используется LiveEmotionPanel. */
export function EmotionPanel({
  participants,
  elapsed,
}: {
  participants: SnapshotParticipant[];
  /** Длительность встречи, с – для отметок моментов */
  elapsed: number;
}) {
  const [markers, setMarkers] = useState<number[]>([]);

  return (
    <div className="flex flex-col gap-5">
      <EmotionSummary participants={participants} />
      <section aria-labelledby="people-title" className="flex flex-col gap-2">
        <h2
          id="people-title"
          className="text-xs font-medium tracking-wide text-room-muted uppercase"
        >
          Участники
        </h2>
        <ul className="flex flex-col gap-2">
          {participants.map((p) => (
            <li
              key={p.participant_id}
              className="flex flex-col gap-2 rounded-lg border border-room-border bg-room-surface p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">{p.display_name}</span>
                <EmotionIndicator data={p} className="shrink-0 bg-transparent px-0" />
              </div>
              {p.state === 'analyzing' && p.last && <ProbabilityBar p={p.last.p} />}
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <Button
          variant="room"
          className="self-start"
          onClick={() => setMarkers((m) => [...m, elapsed])}
        >
          <Flag aria-hidden />
          Отметить момент
        </Button>
        {markers.length > 0 && (
          <p className="text-xs text-room-muted" aria-live="polite">
            Отмечено для отчета: {markers.map(formatDuration).join(', ')}
          </p>
        )}
      </section>

      <p className="rounded-md border border-room-border p-3 text-xs leading-relaxed text-room-muted">
        Результаты отражают внешнее выражение лица и носят рекомендательный характер. Это не оценка
        личности.
      </p>
    </div>
  );
}
