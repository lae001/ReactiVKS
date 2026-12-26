import { act, renderHook } from '@testing-library/react';
import { useLayoutEffect } from 'react';

import {
  CHAT_SYNC_TOPIC,
  encodeHistory,
  encodeRequest,
  loadChat,
  MAX_REPLY_DELAY_MS,
  parseSync,
  RECOVERY_WINDOW_MS,
  REQUEST_INTERVAL_MS,
  REQUESTER_QUIET_MS,
  saveChat,
  type StoredMessage,
} from './chat-history';
import { type LiveChatMessage, useRoomChat } from './use-room-chat';

const NOW = Date.parse('2026-10-29T10:00:00Z');
const stored = (n: number, extra: Partial<StoredMessage> = {}): StoredMessage => ({
  id: `m${n}`,
  from: 'p_b',
  name: 'Борис',
  text: `текст ${n}`,
  at: NOW - 60_000 + n * 1000,
  ...extra,
});
const liveMsg = (n: number, identity = 'p_b'): LiveChatMessage => ({
  id: `m${n}`,
  message: `текст ${n}`,
  timestamp: NOW - 60_000 + n * 1000,
  from: { identity, name: identity === 'p_b' ? 'Борис' : 'Анна', isLocal: identity === 'p_self' },
});
const from = (identity: string) => ({ identity, name: identity, isLocal: false });
const request = (sender: string) => ({
  topic: CHAT_SYNC_TOPIC,
  payload: encodeRequest(),
  from: from(sender),
});
const history = (sender: string, messages: StoredMessage[]) =>
  encodeHistory(messages).map((payload) => ({
    topic: CHAT_SYNC_TOPIC,
    payload,
    from: from(sender),
  }));

function setup(
  props: {
    live?: LiveChatMessage[];
    humans?: string[];
    selfIdentity?: string;
    connected?: boolean;
  } = {},
) {
  const publish = vi.fn().mockResolvedValue(undefined);
  const hook = renderHook(
    (p: typeof props) =>
      useRoomChat({
        meetingId: 'm-1',
        live: p.live ?? [],
        selfIdentity: p.selfIdentity ?? 'p_self',
        humans: p.humans ?? ['p_self', 'p_b'],
        connected: p.connected ?? true,
        publish,
      }),
    { initialProps: props },
  );
  return { publish, hook };
}

const syncCalls = (publish: ReturnType<typeof vi.fn>) =>
  publish.mock.calls.filter(([, options]) => options.topic === CHAT_SYNC_TOPIC);

describe('история чата', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('обновление после отправки восстанавливает пропущенный текст у другого гостя без дубля', () => {
    const receiver = setup({ selfIdentity: 'p_b' });
    const own = liveMsg(59, 'p_self');
    const sender = setup({ live: [own] });
    sender.hook.unmount();
    const rejoined = setup();
    const payload = syncCalls(rejoined.publish)[0]![0];
    const packet = { ...request('p_self'), payload };
    act(() => receiver.hook.result.current.receive(packet));
    expect(receiver.hook.result.current.messages).toEqual([
      expect.objectContaining({ id: own.id, text: own.message, from: 'p_self', name: 'p_self' }),
    ]);
    act(() => vi.advanceTimersByTime(REQUEST_INTERVAL_MS + 1));
    act(() => receiver.hook.result.current.receive(packet));
    receiver.hook.rerender({ selfIdentity: 'p_b', live: [own] });
    expect(receiver.hook.result.current.messages).toHaveLength(1);
    expect(receiver.hook.result.current.messages[0]?.name).toBe('Анна');
  });

  it('не прикладывает чужую историю, старый текст и сообщения другого участника вкладки', () => {
    const getRequest = (selfIdentity: string) => {
      const { publish, hook } = setup({ selfIdentity });
      hook.unmount();
      return parseSync(syncCalls(publish)[0]![0], Date.now());
    };
    const empty = { v: 1, type: 'history_request' };
    saveChat('m-1', [stored(59, { from: 'p_self' })]);
    expect(getRequest('p_self')).toEqual(empty);
    setup({ live: [liveMsg(59, 'p_self')] }).hook.unmount();
    expect(getRequest('p_b')).toEqual(empty);
    vi.advanceTimersByTime(RECOVERY_WINDOW_MS);
    expect(getRequest('p_self')).toEqual(empty);
  });

  it('отбрасывает приписанный другому автору текст и просроченную копию', () => {
    const { hook } = setup();
    const payload = encodeRequest(stored(59));
    act(() => hook.result.current.receive({ ...request('p_other'), payload }));
    act(() => vi.advanceTimersByTime(RECOVERY_WINDOW_MS));
    act(() => hook.result.current.receive({ ...request('p_b'), payload }));
    expect(hook.result.current.messages).toEqual([]);
  });

  it('к моменту показа своего сообщения оно уже сохранено для немедленной перезагрузки', () => {
    const publish = vi.fn().mockResolvedValue(undefined);
    const saved = vi.fn();
    const hook = renderHook(
      (live: LiveChatMessage[]) => {
        const { messages } = useRoomChat({
          meetingId: 'm-1',
          live,
          selfIdentity: 'p_self',
          humans: ['p_self'],
          connected: true,
          publish,
        });
        useLayoutEffect(() => {
          if (messages.length) saved(loadChat('m-1'));
        }, [messages]);
      },
      { initialProps: [] as LiveChatMessage[] },
    );
    hook.rerender([liveMsg(1, 'p_self')]);
    expect(saved).toHaveBeenCalledWith([expect.objectContaining({ id: 'm1' })]);
  });

  it('после обновления страницы своя история видна и дальше дополняется живыми сообщениями', () => {
    saveChat('m-1', [stored(1), stored(2)]);
    const { hook } = setup();
    expect(hook.result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2']);

    hook.rerender({ live: [liveMsg(3)] });
    expect(hook.result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    // записано во вкладку: переживет следующее обновление
    expect(loadChat('m-1').map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });

  it('сброс потока LiveKit при перезагрузке не затирает сообщения, пришедшие во время звонка', () => {
    saveChat('m-1', [stored(1)]);
    const { hook } = setup({ live: [liveMsg(2)] });
    hook.rerender({ connected: false, live: [] });
    hook.unmount();
    expect(setup().hook.result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('после выхода отключение LiveKit не записывает старую историю заново', () => {
    saveChat('m-1', [stored(1)]);
    const { hook } = setup({ live: [liveMsg(2)] });
    sessionStorage.clear();
    hook.rerender({ connected: false, live: [] });
    expect(loadChat('m-1')).toEqual([]);
  });

  it('одно и то же сообщение из хранилища и из живого потока не дублируется', () => {
    saveChat('m-1', [stored(1)]);
    const { hook } = setup({ live: [liveMsg(1)] });
    expect(hook.result.current.messages).toHaveLength(1);
  });

  it('при входе отправляется запрос истории (reliable, vks.chat.sync) без повтора при рендере', () => {
    const { publish, hook } = setup({ connected: false });
    expect(syncCalls(publish)).toHaveLength(0);
    hook.rerender({ connected: true });
    hook.rerender({ connected: true, live: [liveMsg(1)] });
    const calls = syncCalls(publish);
    expect(calls).toHaveLength(1);
    expect(calls[0]![1]).toEqual({ reliable: true, topic: CHAT_SYNC_TOPIC });
    expect(new TextDecoder().decode(calls[0]![0])).toBe('{"v":1,"type":"history_request"}');
  });

  it('если при входе запрос потерян, повторяет его один раз после лимита', () => {
    const { publish } = setup();
    act(() => void vi.advanceTimersByTime(REQUEST_INTERVAL_MS - 1));
    expect(syncCalls(publish)).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(MAX_REPLY_DELAY_MS + 1));
    expect(syncCalls(publish)).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(syncCalls(publish)).toHaveLength(2);
  });

  it('не повторяет запрос после ответа, ухода собеседника и закрытия комнаты', () => {
    const answered = setup();
    const alone = setup();
    const closed = setup();
    act(() => answered.hook.result.current.receive(history('p_b', [stored(1)])[0]!));
    alone.hook.rerender({ humans: ['p_self'] });
    closed.hook.unmount();
    act(() => void vi.advanceTimersByTime(60_000));
    for (const { publish } of [answered, alone, closed]) expect(syncCalls(publish)).toHaveLength(1);
  });

  it('новый участник получает ответ, дедуплицированный и по времени; история не считается живым потоком', () => {
    const { hook } = setup({ humans: ['p_self', 'p_b'] });
    const messages = [stored(2), stored(1), stored(3)];
    act(() => {
      for (const part of history('p_b', messages)) hook.result.current.receive(part);
      for (const part of history('p_b', messages)) hook.result.current.receive(part); // повтор
    });
    expect(hook.result.current.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });

  describe('кто отвечает', () => {
    it('отвечает только участник с наименьшей identity среди остальных, с задержкой 0–300 мс', () => {
      saveChat('m-1', [stored(1), stored(2)]);
      // p_a (я) – наименьшая среди остальных, кроме запросившего p_z
      const mine = setup({ selfIdentity: 'p_a', humans: ['p_a', 'p_m', 'p_z'] });
      const baseline = syncCalls(mine.publish).length; // собственный запрос при входе
      act(() => mine.hook.result.current.receive(request('p_z')));
      expect(syncCalls(mine.publish)).toHaveLength(baseline); // еще не отправлено: ждем задержку
      act(() => void vi.advanceTimersByTime(MAX_REPLY_DELAY_MS));
      expect(syncCalls(mine.publish).length).toBeGreaterThan(baseline);
      const reply = syncCalls(mine.publish).at(-1)!;
      expect(reply[1]).toEqual({ reliable: true, topic: CHAT_SYNC_TOPIC });

      // p_m – не наименьшая (p_a меньше): молчит
      const other = setup({ selfIdentity: 'p_m', humans: ['p_a', 'p_m', 'p_z'] });
      const before = syncCalls(other.publish).length;
      act(() => other.hook.result.current.receive(request('p_z')));
      act(() => void vi.advanceTimersByTime(1000));
      expect(syncCalls(other.publish)).toHaveLength(before);
    });

    it('запросивший не отвечает сам себе: если остальных нет – ответа нет', () => {
      saveChat('m-1', [stored(1)]);
      const { publish, hook } = setup({ selfIdentity: 'p_a', humans: ['p_a'] });
      const before = syncCalls(publish).length;
      act(() => hook.result.current.receive(request('p_a')));
      act(() => void vi.advanceTimersByTime(1000));
      expect(syncCalls(publish)).toHaveLength(before);
    });

    it('если до отправки пришел чужой ответ, свой не отправляется', () => {
      saveChat('m-1', [stored(1)]);
      const { publish, hook } = setup({ selfIdentity: 'p_a', humans: ['p_a', 'p_m', 'p_z'] });
      const before = syncCalls(publish).length;
      act(() => hook.result.current.receive(request('p_z')));
      act(() => void vi.advanceTimersByTime(1));
      for (const part of history('p_m', [stored(5)])) act(() => hook.result.current.receive(part));
      act(() => void vi.advanceTimersByTime(MAX_REPLY_DELAY_MS));
      expect(syncCalls(publish)).toHaveLength(before);
    });

    it('запросы истории не чаще одного в 5 секунд от одного участника', () => {
      saveChat('m-1', [stored(1)]);
      const { publish, hook } = setup({ selfIdentity: 'p_a', humans: ['p_a', 'p_z'] });
      const before = syncCalls(publish).length;
      act(() => hook.result.current.receive(request('p_z')));
      act(() => void vi.advanceTimersByTime(MAX_REPLY_DELAY_MS));
      const afterFirst = syncCalls(publish).length;
      expect(afterFirst).toBeGreaterThan(before);

      act(() => hook.result.current.receive(request('p_z')));
      act(() => void vi.advanceTimersByTime(MAX_REPLY_DELAY_MS));
      expect(syncCalls(publish)).toHaveLength(afterFirst);

      act(() => void vi.advanceTimersByTime(REQUEST_INTERVAL_MS));
      act(() => hook.result.current.receive(request('p_z')));
      act(() => void vi.advanceTimersByTime(MAX_REPLY_DELAY_MS));
      expect(syncCalls(publish).length).toBeGreaterThan(afterFirst);
    });
  });

  describe('чужие данные не доверенные', () => {
    it('история от участника, который сам только что запросил ее, не принимается', () => {
      const { hook } = setup({ humans: ['p_self', 'p_x'] });
      act(() => hook.result.current.receive(request('p_x')));
      for (const part of history('p_x', [stored(1)])) act(() => hook.result.current.receive(part));
      expect(hook.result.current.messages).toEqual([]);

      // спустя время он уже мог получить историю и может ей делиться
      act(() => void vi.advanceTimersByTime(REQUESTER_QUIET_MS + 1));
      for (const part of history('p_x', [stored(1)])) act(() => hook.result.current.receive(part));
      expect(hook.result.current.messages).toHaveLength(1);
    });

    it('чужая тема, собственные данные, мусор и подделка схемы отбрасываются', () => {
      const { hook } = setup();
      const bad = [
        { topic: 'lk.chat', payload: encodeRequest(), from: from('p_b') },
        { topic: CHAT_SYNC_TOPIC, payload: encodeRequest(), from: undefined },
        {
          topic: CHAT_SYNC_TOPIC,
          payload: encodeRequest(),
          from: { ...from('p_self'), isLocal: true },
        },
        { topic: CHAT_SYNC_TOPIC, payload: new TextEncoder().encode('мусор'), from: from('p_b') },
        {
          topic: CHAT_SYNC_TOPIC,
          payload: new TextEncoder().encode(
            JSON.stringify({
              v: 1,
              type: 'history',
              part: 1,
              parts: 1,
              messages: [{ id: 'x', text: 1 }],
            }),
          ),
          from: from('p_b'),
        },
        {
          topic: CHAT_SYNC_TOPIC,
          payload: new TextEncoder().encode(
            JSON.stringify({
              v: 1,
              type: 'history',
              part: 1,
              parts: 1,
              messages: [{ ...stored(1), text: 'я'.repeat(3000) }],
            }),
          ),
          from: from('p_b'),
        },
      ];
      act(() => bad.forEach((message) => hook.result.current.receive(message)));
      expect(hook.result.current.messages).toEqual([]);
    });
  });
});
