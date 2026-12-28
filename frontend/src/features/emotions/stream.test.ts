import { EMOTION_LABELS } from '@/shared/config/emotions';
import { emptyEmotions, reduceEmotions } from './stream';

const snapshot = {
  type: 'subscribed',
  meeting_id: 'm',
  snapshot: {
    labels: EMOTION_LABELS,
    analysis: { state: 'active' },
    participants: [
      { participant_id: 'p', display_name: 'Гость', role: 'guest', state: 'analyzing', last: null },
    ],
  },
};
const update = {
  type: 'emotion.update',
  meeting_id: 'm',
  items: [
    {
      participant_id: 'p',
      state: 'analyzing',
      ts: '2026-11-12T10:00:00.000Z',
      dominant: 'happy',
      confidence: 0.7,
      p: [0, 0, 0, 0.7, 0, 0, 0.3],
    },
  ],
};
it('применяет snapshot и обновления по идентификатору, отзыв очищает текущую эмоцию', () => {
  const initial = reduceEmotions(emptyEmotions(), snapshot, 'm');
  const live = reduceEmotions(initial, update, 'm');
  expect(live.participants[0]?.last?.dominant).toBe('happy');
  const revoked = reduceEmotions(
    live,
    {
      type: 'participant.status',
      meeting_id: 'm',
      participant_id: 'p',
      display_name: 'Гость',
      state: 'no_consent',
    },
    'm',
  );
  expect(revoked.participants[0]?.last).toBeNull();
  expect(revoked.participants[0]?.state).toBe('no_consent');
  expect(revoked.history.p).toBeUndefined();
  expect(live.history.p).toHaveLength(1);
  expect(reduceEmotions(revoked, snapshot, 'm').history.p).toBeUndefined();
  const delayedNoFace = reduceEmotions(
    revoked,
    { ...update, items: [{ participant_id: 'p', state: 'no_face', ts: update.items[0]!.ts }] },
    'm',
  );
  expect(delayedNoFace.participants[0]?.state).toBe('no_consent');
  expect(reduceEmotions(delayedNoFace, update, 'm').participants[0]?.last).toBeNull();
});
it.each(['no_consent', 'left'])(
  'при переподключении удаляет график участника со статусом %s',
  (state) => {
    const live = reduceEmotions(reduceEmotions(emptyEmotions(), snapshot, 'm'), update, 'm');
    const result = reduceEmotions(
      live,
      {
        ...snapshot,
        snapshot: {
          ...snapshot.snapshot,
          participants: [{ ...snapshot.snapshot.participants[0], state }],
        },
      },
      'm',
    );
    expect(result.history.p).toBeUndefined();
    expect(result.participants[0]?.state).toBe(state);
  },
);
it('игнорирует другую встречу, неизвестный тип и неверные вероятности', () => {
  const initial = reduceEmotions(emptyEmotions(), snapshot, 'm');
  expect(reduceEmotions(initial, update, 'other')).toBe(initial);
  expect(reduceEmotions(initial, { type: 'future' }, 'm')).toBe(initial);
  expect(reduceEmotions(initial, { ...update, items: [{ ...update.items[0], p: [9] }] }, 'm')).toBe(
    initial,
  );
});
it('сбой ML очищает актуальные эмоции', () => {
  const live = reduceEmotions(reduceEmotions(emptyEmotions(), snapshot, 'm'), update, 'm');
  const failed = reduceEmotions(
    live,
    { type: 'analysis.status', meeting_id: 'm', state: 'unavailable' },
    'm',
  );
  expect(failed.analysis).toBe('unavailable');
  expect(failed.participants[0]?.last).toBeNull();
});

it('принимает время realtime-service со смещением и сравнивает моменты с точностью сервера', () => {
  const reading = { ...update.items[0]!, ts: '2026-11-12T10:00:00.123456+00:00' };
  const initial = reduceEmotions(
    emptyEmotions(),
    {
      ...snapshot,
      snapshot: {
        ...snapshot.snapshot,
        participants: [{ ...snapshot.snapshot.participants[0], last: reading }],
      },
    },
    'm',
  );
  expect(initial.participants[0]?.last?.ts).toBe(reading.ts);
  const withSample = (data: typeof initial, ts: string) =>
    reduceEmotions(data, { ...update, items: [{ ...reading, ts }] }, 'm');
  const latest = '2026-11-12T08:00:00.123457-02:00';
  const live = withSample(initial, latest);
  expect(live.lastTs).toBe(latest);
  expect(live.participants[0]?.last?.ts).toBe(latest);
  const duplicate = withSample(live, '2026-11-12T10:00:00.1234570Z');
  const older = withSample(duplicate, '2026-11-12T12:00:00.123456+02:00');
  expect(older.history.p).toEqual([{ ts: latest, confidence: 0.7 }]);
  expect(older.lastTs).toBe(latest);
});

it('снимок с кадром без лица сохраняет остальных участников и не рисует вероятности для пустого кадра', () => {
  const data = reduceEmotions(
    emptyEmotions(),
    {
      ...snapshot,
      snapshot: {
        ...snapshot.snapshot,
        participants: [
          ...snapshot.snapshot.participants,
          {
            participant_id: 'q',
            role: 'guest',
            display_name: 'Анна',
            state: 'no_face',
            last: { ts: '2026-11-12T10:00:00.123456+00:00' },
          },
        ],
      },
    },
    'm',
  );
  expect(data.participants.map((p) => p.participant_id)).toEqual(['p', 'q']);
  expect(data.participants[1]).toMatchObject({ state: 'no_face', last: null });
});
