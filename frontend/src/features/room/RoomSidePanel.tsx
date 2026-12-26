import { X } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

import { cn } from '@/shared/lib/utils';
import { Button } from '@/shared/ui/button';
import { ChatPanel, type ChatMessage } from './ChatPanel';
import type { SidePanelTab } from './types';

const titles: Record<SidePanelTab, string> = {
  participants: 'Участники',
  emotions: 'Эмоции',
  chat: 'Чат',
};

export function RoomSidePanel({
  panel,
  onChange,
  showEmotions,
  count,
  children,
  messages,
  onSend,
  connected = true,
}: {
  panel: SidePanelTab | null;
  onChange: (tab: SidePanelTab | null) => void;
  showEmotions: boolean;
  count: number;
  children: ReactNode;
  messages: ChatMessage[];
  onSend: (text: string) => Promise<void> | void;
  connected?: boolean;
}) {
  // Держим черновик только в памяти встречи, включая время, когда панель закрыта.
  const [text, setText] = useState('');
  const [status, setStatus] = useState<'idle' | 'pending' | 'failed'>('idle');
  const active = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const opened = panel !== null;
  useLayoutEffect(() => {
    if (opened && document.activeElement instanceof HTMLElement) {
      opener.current = document.activeElement;
    }
  }, [opened]);
  useLayoutEffect(() => {
    active.current?.focus({ preventScroll: true });
  }, [panel]);

  if (!panel) return null;
  const tabs: SidePanelTab[] = showEmotions
    ? ['participants', 'emotions', 'chat']
    : ['participants', 'chat'];
  function close() {
    onChange(null);
    opener.current?.focus({ preventScroll: true });
  }
  async function send(value: string) {
    if (status === 'pending' || !connected) return;
    setStatus('pending');
    try {
      await onSend(value);
      setText('');
      setStatus('idle');
    } catch {
      setStatus('failed');
    }
  }
  return (
    <aside
      aria-label={titles[panel]}
      className="absolute inset-0 z-10 flex min-w-0 flex-col border-room-border bg-room sm:left-auto sm:w-96 sm:border-l lg:static lg:w-96"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-room-border px-2">
        <div role="tablist" aria-label="Боковая панель" className="flex min-w-0 flex-1 gap-1">
          {tabs.map((tab, index) => (
            <button
              type="button"
              key={tab}
              role="tab"
              id={`tab-${tab}`}
              ref={panel === tab ? active : undefined}
              tabIndex={panel === tab ? 0 : -1}
              aria-selected={panel === tab}
              aria-controls="side-panel"
              onClick={() => onChange(tab)}
              onKeyDown={(e) => {
                const keys: Record<string, number> = {
                  ArrowRight: (index + 1) % tabs.length,
                  ArrowLeft: (index + tabs.length - 1) % tabs.length,
                  Home: 0,
                  End: tabs.length - 1,
                };
                const next = keys[e.key];
                if (next === undefined) return;
                e.preventDefault();
                onChange(tabs[next]!);
              }}
              className={cn(
                'h-8 truncate rounded-md px-2 text-sm text-room-muted transition-colors hover:text-room-foreground focus-visible:outline-2 focus-visible:outline-room-muted sm:px-3',
                panel === tab && 'bg-room-surface text-room-foreground',
              )}
            >
              {titles[tab]}
              {tab === 'participants' && ` · ${count}`}
            </button>
          ))}
        </div>
        <Button
          variant="room"
          size="icon"
          className="size-8 bg-transparent"
          onClick={close}
          aria-label="Закрыть панель"
        >
          <X />
        </Button>
      </div>
      <div
        id="side-panel"
        role="tabpanel"
        aria-labelledby={`tab-${panel}`}
        className="min-h-0 flex-1 overflow-y-auto p-4"
      >
        {panel === 'chat' ? (
          <ChatPanel
            messages={messages}
            onSend={send}
            text={text}
            onChange={(value) => {
              setText(value);
              if (status === 'failed') setStatus('idle');
            }}
            status={status}
            connected={connected}
          />
        ) : (
          children
        )}
      </div>
    </aside>
  );
}
