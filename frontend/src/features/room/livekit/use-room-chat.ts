import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  CHAT_SYNC_TOPIC,
  chooseResponder,
  createRequestLimiter,
  encodeHistory,
  encodeRequest,
  loadChat,
  MAX_REPLY_DELAY_MS,
  mergeMessages,
  parseSync,
  RECOVERY_WINDOW_MS,
  REQUEST_INTERVAL_MS,
  REQUESTER_QUIET_MS,
  saveChat,
  type StoredMessage,
} from './chat-history';
import type { IncomingData, PublishData } from './reactions';
import { readJson, roomKey, writeJson } from './room-state';

/** Сообщение чата LiveKit (`ReceivedChatMessage`) в том, что нужно истории. */
export interface LiveChatMessage {
  id: string;
  message: string;
  timestamp: number;
  from?: { identity?: string; name?: string; isLocal?: boolean } | null;
}

/**
 * Чат со своей историей: сообщения из LiveKit, сохраненные во вкладке (переживают обновление
 * страницы) и полученные от других участников при входе. Историческая пачка в счетчик непрочитанных и в
 * уведомления не попадает: они считаются по живому потоку. Реакции в историю не входят.
 */
export function useRoomChat({
  meetingId,
  live,
  selfIdentity,
  humans,
  connected,
  publish,
}: {
  meetingId: string;
  live: LiveChatMessage[];
  selfIdentity: string;
  /** identity людей в комнате (без служебных участников) */
  humans: string[];
  connected: boolean;
  publish: PublishData;
}) {
  const [stored] = useState(() => loadChat(meetingId));
  // Не пересылаем от своего имени чужую историю, даже если в ней указан наш identity.
  const [lastSent] = useState(() => {
    const id = readJson(roomKey.lastSent(meetingId));
    return stored.find((item) => item.id === id);
  });
  const [received, setReceived] = useState<StoredMessage[]>([]);

  const liveMessages = useMemo<StoredMessage[]>(
    () =>
      live.flatMap((m) =>
        m.from?.identity && m.message
          ? [
              {
                id: m.id,
                from: m.from.identity,
                name: m.from.name || 'Участник',
                text: m.message.slice(0, 2000),
                at: m.timestamp,
              },
            ]
          : [],
      ),
    [live],
  );
  const messages = useMemo(
    () => mergeMessages(stored, liveMessages, received),
    [stored, received, liveMessages],
  );

  // Сохраняем до показа сообщения: вкладку могут сразу обновить.
  // При отключении LiveKit не затираем историю и не возвращаем её после выхода.
  useLayoutEffect(() => {
    if (!connected || !messages.length) return;
    saveChat(meetingId, messages);
    const last = live.at(-1);
    if (last?.from?.isLocal) writeJson(roomKey.lastSent(meetingId), last.id);
  }, [connected, meetingId, messages, live]);

  // Свежие значения для обработчиков, которые живут дольше одного рендера
  const latest = useRef({ messages, humans, selfIdentity, publish });
  useEffect(() => {
    latest.current = { messages, humans, selfIdentity, publish };
  });

  const requestLimiter = useRef(createRequestLimiter());
  /** Когда участник последний раз запросил историю: от только что вошедшего историю не принимаем */
  const requestedAt = useRef(new Map<string, number>());
  /** Когда последний раз пришел чужой ответ: ожидающий свой ответ в этом случае не отправляется */
  const lastHistoryAt = useRef(0);

  // При входе в комнату запрашиваем историю у тех, кто в ней уже есть
  const requested = useRef(false);
  const retried = useRef(false);
  useEffect(() => {
    if (!connected) return;
    function request() {
      const recent =
        lastSent &&
        lastSent.from === latest.current.selfIdentity &&
        Date.now() - lastSent.at <= RECOVERY_WINDOW_MS
          ? lastSent
          : undefined;
      void latest.current
        .publish(encodeRequest(recent), { reliable: true, topic: CHAT_SYNC_TOPIC })
        .catch(() => undefined);
    }
    if (!requested.current) {
      requested.current = true;
      request();
    }
    // У остальных участников на момент первого запроса ещё может не быть
    // данных о госте. Без ответа повторяем один раз с учётом лимита запросов.
    const hasPeers = () => latest.current.humans.some((id) => id !== latest.current.selfIdentity);
    if (!hasPeers() || retried.current || lastHistoryAt.current) return;
    const timer = setTimeout(() => {
      if (lastHistoryAt.current || !hasPeers()) return;
      retried.current = true;
      request();
    }, REQUEST_INTERVAL_MS + MAX_REPLY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [connected, lastSent]);

  const receive = useCallback((message: IncomingData) => {
    if (message.topic !== CHAT_SYNC_TOPIC || !message.from || message.from.isLocal) return;
    const sender = message.from.identity;
    if (!sender) return;
    const sync = parseSync(message.payload);
    if (sync === null) return;
    const now = Date.now();

    if (sync.type === 'history_request') {
      if (!requestLimiter.current(sender, now)) return;
      requestedAt.current.set(sender, now);
      // sendText может завершиться перед обновлением вкладки, пока данные ещё в пути.
      if (sync.lastSent?.from === sender) {
        const restored = { ...sync.lastSent, name: message.from.name || 'Участник' };
        setReceived((current) => mergeMessages(current, [restored]));
      }
      const { humans: people, selfIdentity: self, messages: have, publish: send } = latest.current;
      // отвечает один: наименьшая identity среди остальных (не считая запросившего)
      if (chooseResponder([...new Set([...people, self])], sender) !== self) return;
      const asked = now;
      setTimeout(() => {
        // уже ответил другой – свой ответ не нужен
        if (lastHistoryAt.current >= asked) return;
        for (const chunk of encodeHistory(
          latest.current.messages.length > 0 ? latest.current.messages : have,
        )) {
          void send(chunk, { reliable: true, topic: CHAT_SYNC_TOPIC }).catch(() => undefined);
        }
      }, Math.random() * MAX_REPLY_DELAY_MS);
      return;
    }

    // history: не принимаем от того, кто сам только что запросил историю (своей у него еще нет)
    const asked = requestedAt.current.get(sender);
    if (asked !== undefined && now - asked < REQUESTER_QUIET_MS) return;
    lastHistoryAt.current = now;
    if (sync.messages.length > 0) setReceived((current) => mergeMessages(current, sync.messages));
  }, []);

  return { messages, receive };
}
