import { useId } from 'react';
import type { SnapshotParticipant } from '@/shared/api/types';
import { EMOTION_LABELS, EMOTION_META } from '@/shared/config/emotions';
import { formatPercent } from '@/shared/lib/format';
import { EmotionIcon } from '@/shared/ui/emotion-icon';
import { ProbabilityBar } from './EmotionIndicator';
import { summarize } from './summary';

export function EmotionSummary({ participants }: { participants: SnapshotParticipant[] }) {
  const titleId = useId();
  const summary = summarize(participants);
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <h2 id={titleId} className="text-xs font-medium tracking-wide text-room-muted uppercase">
        Сводка встречи
      </h2>
      {summary ? (
        <>
          <ProbabilityBar p={summary.mean} className="h-3" />
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            {EMOTION_LABELS.map((e, i) => (
              <li key={e} className="flex items-center gap-1.5">
                <EmotionIcon label={e} className="size-3.5" />
                {EMOTION_META[e].title}
                <span className="ml-auto text-room-muted">
                  {formatPercent(summary.mean[i] ?? 0)}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-sm">
            Доля негативных эмоций:{' '}
            <span className="font-semibold">{formatPercent(summary.negativeShare)}</span>
            <span className="text-room-muted"> · анализируется {summary.analyzed}</span>
          </p>
        </>
      ) : (
        <p className="text-sm text-room-muted">Пока нет данных для сводки.</p>
      )}
    </section>
  );
}
