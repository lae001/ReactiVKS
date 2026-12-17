import { Send } from 'lucide-react';
import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/shared/ui/button';
import { MAX_TEXT_LENGTH } from './livekit/chat-history';

export interface ChatMessage {
  id: string;
  author: string;
  text: string;
  /** Время от начала встречи, «мм:сс» */
  at: string;
}

// При открытии чата и получении истории показываем последние сообщения.
// Если участник прокрутил переписку вверх, оставляем его на месте.
export function ChatPanel({
  messages,
  onSend,
}: {
  messages: ChatMessage[];
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState('');

  const list = useRef<HTMLOListElement>(null);
  const followLatest = useRef(true);
  const lastId = messages.at(-1)?.id;
  const tooLong = text.trim().length > MAX_TEXT_LENGTH;

  useLayoutEffect(() => {
    const node = list.current;
    if (node && followLatest.current) node.scrollTop = node.scrollHeight;
  }, [lastId, messages.length]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value || tooLong) return;
    followLatest.current = true;
    onSend(value);
    setText('');
  }

  return (
    <div className="flex h-full min-w-0 flex-col gap-3">
      <ol
        ref={list}
        aria-label="Сообщения встречи"
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto rounded-sm wrap-anywhere focus-visible:outline-2 focus-visible:outline-room-muted"
        aria-live="polite"
        onScroll={({ currentTarget }) => {
          followLatest.current =
            currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight <= 8;
        }}
      >
        {messages.map((m) => (
          <li key={m.id} className="flex flex-col gap-0.5 text-sm">
            <span className="text-xs text-room-muted">
              {m.author} · {m.at}
            </span>
            <span>{m.text}</span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-room-muted">Сообщения не сохраняются после встречи.</p>
      {tooLong && (
        <p id="chat-error" role="alert" className="text-sm text-room-foreground">
          Сократите сообщение до {MAX_TEXT_LENGTH} символов или отправьте его по частям.
        </p>
      )}
      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Сообщение
        </label>
        <input
          id="chat-input"
          value={text}
          aria-invalid={tooLong || undefined}
          aria-describedby={tooLong ? 'chat-error' : undefined}
          onChange={(e) => setText(e.target.value)}
          placeholder="Сообщение всем"
          autoComplete="off"
          className="h-9 min-w-0 flex-1 rounded-md border border-room-border bg-room-surface px-3 text-sm outline-none placeholder:text-room-muted focus-visible:border-primary"
        />
        <Button disabled={tooLong} type="submit" size="icon" aria-label="Отправить">
          <Send />
        </Button>
      </form>
    </div>
  );
}
