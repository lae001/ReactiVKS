import { RoomEvent, type Room } from 'livekit-client';
import { useEffect, useState } from 'react';

import { MAX_TEXT_LENGTH } from './chat-history';
import type { LiveChatMessage } from './use-room-chat';

const CHAT_TOPIC = 'lk.chat';

/** У гостя без медиадорожек текст может прийти до события ParticipantConnected.
 * Сохраняем identity из потока LiveKit, а имя берём только из данных участника. */
export function useLiveChat(room: Room) {
  const [chatMessages, setMessages] = useState<LiveChatMessage[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    room.registerTextStreamHandler(CHAT_TOPIC, async (reader, { identity }) => {
      if (!identity || identity === room.localParticipant.identity) return;
      const { id, timestamp } = reader.info;
      try {
        const message = await reader.readAll({ signal: controller.signal });
        if (!message || controller.signal.aborted) return;
        const name = room.getParticipantByIdentity(identity)?.name;
        setMessages((current) => [
          ...current,
          { id, timestamp, message: message.slice(0, MAX_TEXT_LENGTH), from: { identity, name } },
        ]);
      } catch {
        // При разрыве соединения незавершённое сообщение в историю не попадает.
      }
    });
    function resolveName({ identity, name }: { identity: string; name?: string }) {
      if (!name) return;
      setMessages((current) =>
        current.map((item) =>
          item.from?.identity === identity && !item.from.name
            ? { ...item, from: { identity, name } }
            : item,
        ),
      );
    }
    room.on(RoomEvent.ParticipantConnected, resolveName);
    return () => {
      controller.abort();
      room.off(RoomEvent.ParticipantConnected, resolveName);
      room.unregisterTextStreamHandler(CHAT_TOPIC);
    };
  }, [room]);

  async function send(text: string) {
    const from = room.localParticipant;
    const { id, timestamp } = await from.sendText(text, { topic: CHAT_TOPIC });
    setMessages((current) => [...current, { id, timestamp, message: text, from }]);
  }

  return { chatMessages, send };
}
