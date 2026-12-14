import { useEmotions } from '@/features/emotions/use-emotions';
import { LiveEmotionPanel } from '@/features/emotions/LiveEmotionPanel';
import {
  RoomAudioRenderer,
  useChat,
  useConnectionState,
  useDataChannel,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
} from '@livekit/components-react';
import { ConnectionState, LocalAudioTrack, MediaDeviceFailure } from 'livekit-client';
import { X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { meetingErrorMessage } from '@/features/meetings/errors';
import { paths } from '@/shared/config/routes';
import { formatDuration } from '@/shared/lib/format';
import type { RoomEntry } from '@/shared/lib/room-entry';
import { cn } from '@/shared/lib/utils';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { CopyLinkButton } from '@/shared/ui/copy-link-button';

import { ChatPanel } from '../ChatPanel';
import { EmotionPanel } from '@/features/emotions/EmotionPanel';

import { ConfirmDialog } from '../ConfirmDialog';
import { ControlBar } from '../ControlBar';
import { ParticipantsPanel } from '../ParticipantsPanel';
import type { SidePanelTab } from '../types';

import { CHAT_SYNC_TOPIC } from './chat-history';
import { useChatNotifications, useUnreadTitle } from './chat-notifications';
import { ChatToasts } from './ChatToasts';
import { useMeetingElapsed } from './meeting-timer';
import { ConnectionBanner } from './ConnectionBanner';
import { MicTransmissionNotice } from './MicTransmissionNotice';
import { useConsentToggle } from './consent';
import { DevicesPanel } from './DevicesMenu';
import { EMOTIONS_MOCK_NOTICE, mockEmotionSnapshot } from './emotions-mock';
import { confirmText, type PendingAction, useModeration } from './moderation';
import { deviceFailureText } from './notice';
import { isAgent, isService, roomParticipants } from './participants';
import { ReactionsOverlay } from './ReactionsOverlay';
import { type PublishData, REACTION_TOPIC, useReactions } from './reactions';
import { clearRoomState, saveDevices } from './room-state';
import { useRoomChat } from './use-room-chat';
import { RoomGallery } from './RoomGallery';
import type { LiveKitMeeting } from './LiveKitRoomView';

const TAB_TITLE: Record<SidePanelTab, string> = {
  participants: 'Участники',
  emotions: 'Эмоции',
  chat: 'Чат',
};

const clock = (timestamp: number) =>
  new Date(timestamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

/** Содержимое комнаты внутри `<LiveKitRoom>`: шапка, галерея, боковая панель, управление. */
export function RoomShell({
  meeting,
  entry,
  entered,
  onLeaveRequested,
  deviceNotice,
  onDismissNotice,
  onDeviceNotice,
}: {
  meeting: LiveKitMeeting;
  entry: RoomEntry;
  entered: boolean;
  onLeaveRequested: () => void;
  deviceNotice: string | null;
  onDismissNotice: () => void;
  onDeviceNotice: (text: string) => void;
}) {
  const room = useRoomContext();
  // LiveKit начинает слушать pagehide только после подключения. При быстром обновлении
  // вкладки отменяем ещё незавершённый вход, не очищая историю и выбор устройств.
  useEffect(() => {
    function cancelPendingJoin(event: PageTransitionEvent) {
      if (!event.persisted && room.state === ConnectionState.Connecting) void room.disconnect();
    }
    window.addEventListener('pagehide', cancelPendingJoin);
    return () => window.removeEventListener('pagehide', cancelPendingJoin);
  }, [room]);
  const navigate = useNavigate();
  const connectionState = useConnectionState();
  const live = useParticipants();
  const humans = live.filter((p) => !isService(p));
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, microphoneTrack } =
    useLocalParticipant();
  const mic = microphoneTrack?.audioTrack;
  // Чат на LiveKit (тема lk.chat): история живет, пока открыта вкладка, и нигде не сохраняется
  const chat = useChat();
  // Реакции (эмодзи) идут по каналу данных, без гарантии доставки; в чат они не попадают
  const publish = useCallback<PublishData>(
    (data, options) => localParticipant.publishData(data as Uint8Array<ArrayBuffer>, options),
    [localParticipant],
  );
  const reactions = useReactions(publish);
  useDataChannel(REACTION_TOPIC, reactions.receive);
  // История чата: своя во вкладке плюс синхронизация с теми, кто уже в комнате (vks.chat.sync)
  const selfIdentity = localParticipant.identity ?? '';
  const roomChat = useRoomChat({
    meetingId: meeting.id,
    live: chat.chatMessages,
    selfIdentity,
    humans: humans.map((p) => p.identity),
    connected: connectionState === ConnectionState.Connected,
    publish,
  });
  useDataChannel(CHAT_SYNC_TOPIC, roomChat.receive);
  const moderation = useModeration(meeting.id, {
    onEnded: () => {
      clearRoomState(meeting.id);
      navigate(paths.meeting(meeting.id));
    },
  });
  const [panel, setPanelState] = useState<SidePanelTab | null>(null);
  const notifications = useChatNotifications(chat.chatMessages, panel === 'chat');
  useUnreadTitle(notifications.unread);
  // Открытие чата обнуляет счетчик и убирает уведомления
  function setPanel(
    next: SidePanelTab | null | ((current: SidePanelTab | null) => SidePanelTab | null),
  ) {
    const value = typeof next === 'function' ? next(panel) : next;
    if (value === 'chat') notifications.markRead();
    setPanelState(value);
  }
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [chatError, setChatError] = useState(false);
  const isOrganizer = entry.role === 'organizer';
  const realEmotions = import.meta.env.VITE_API_MODE === 'http';
  const emotions = useEmotions(meeting.id, realEmotions && isOrganizer && meeting.analysis_enabled);

  // Время встречи – от ее начала (а не от открытия страницы): переживает обновление
  const elapsed = useMeetingElapsed(
    meeting.id,
    meeting.started_at,
    humans.map((p) => p.joinedAt),
  );
  const people = roomParticipants(live);
  // Организатор знает состояние обработки по heartbeat realtime; гостю доступен только факт присутствия агента.
  const analysisRunning =
    realEmotions && isOrganizer
      ? emotions.data.analysis === 'active' || emotions.data.analysis === 'degraded'
      : live.some(isAgent);
  const self = people.find((p) => p.isSelf);
  const consent = useConsentToggle({ meeting, entry, current: self?.consent ?? 'not_required' });
  const analysisOn = meeting.analysis_enabled && !consent.disabled;
  // Панель эмоций – только организатору и только если во встрече включен анализ
  const showEmotions = isOrganizer && analysisOn;
  const tabs: SidePanelTab[] = showEmotions
    ? ['participants', 'emotions', 'chat']
    : ['participants', 'chat'];

  async function toggle(kind: 'mic' | 'camera') {
    try {
      if (kind === 'mic') await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
      else await localParticipant.setCameraEnabled(!isCameraEnabled);
      // запоминаем состояние во вкладке: после обновления страницы выключенное остается выключенным
      saveDevices(meeting.id, {
        mic: kind === 'mic' ? !isMicrophoneEnabled : isMicrophoneEnabled,
        camera: kind === 'camera' ? !isCameraEnabled : isCameraEnabled,
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : '';
      const failure =
        name === 'NotAllowedError'
          ? MediaDeviceFailure.PermissionDenied
          : name === 'NotFoundError'
            ? MediaDeviceFailure.NotFound
            : name === 'NotReadableError'
              ? MediaDeviceFailure.DeviceInUse
              : undefined;
      onDeviceNotice(deviceFailureText(failure, kind === 'mic' ? 'audioinput' : 'videoinput'));
    }
  }

  const mutation =
    pending?.kind === 'end'
      ? moderation.end
      : pending?.kind === 'remove'
        ? moderation.remove
        : moderation.mute;

  function confirm() {
    if (!pending) return;
    const done = { onSuccess: () => setPending(null) };
    switch (pending.kind) {
      case 'mute_audio':
        return moderation.mute.mutate({ identity: pending.identity, kind: 'audio' }, done);
      case 'mute_video':
        return moderation.mute.mutate({ identity: pending.identity, kind: 'video' }, done);
      case 'remove':
        return moderation.remove.mutate(pending.identity, done);
      case 'end':
        return moderation.end.mutate();
    }
  }

  function cancel() {
    moderation.mute.reset();
    moderation.remove.reset();
    moderation.end.reset();
    setPending(null);
  }

  function ask(action: PendingAction) {
    cancel();
    setPending(action);
  }

  if (!entered) return <div data-testid="lk-state" data-state={connectionState} />;

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-room-border px-4">
        <div className="flex min-w-0 flex-1 items-baseline gap-3">
          <h1 className="truncate text-sm font-medium">{meeting.title}</h1>
          <span className="text-sm text-room-muted" aria-label="Длительность встречи">
            {formatDuration(elapsed)}
          </span>
        </div>
        {analysisRunning && (
          <Badge variant="signal">
            <span className="size-1.5 rounded-full bg-signal-foreground" aria-hidden />
            {realEmotions && !isOrganizer
              ? 'К встрече подключён анализ эмоций'
              : 'Идет анализ эмоций'}
          </Badge>
        )}
        {isOrganizer && meeting.invite_url && (
          <span className="hidden md:block">
            <CopyLinkButton url={meeting.invite_url} variant="room" label="Пригласить" />
          </span>
        )}
      </header>

      <ConnectionBanner />
      {connectionState === ConnectionState.Connected &&
        isMicrophoneEnabled &&
        mic instanceof LocalAudioTrack && (
          <MicTransmissionNotice key={microphoneTrack?.trackSid} track={mic} />
        )}
      <p className="sr-only" aria-live="polite">
        {consent.announcement}
      </p>
      {(deviceNotice || chatError || consent.error) && (
        <p
          role="alert"
          className="flex items-center justify-between gap-3 bg-destructive/15 px-4 py-2 text-sm"
        >
          {deviceNotice ??
            consent.error ??
            'Не удалось отправить сообщение. Проверьте соединение и повторите.'}
          <Button
            variant="room"
            size="icon"
            className="size-7 bg-transparent"
            aria-label="Скрыть сообщение"
            onClick={() => {
              onDismissNotice();
              setChatError(false);
              consent.dismissError();
            }}
          >
            <X />
          </Button>
        </p>
      )}

      <div className="relative flex min-h-0 flex-1">
        <RoomGallery emotions={isOrganizer && realEmotions ? emotions.data.participants : []} />
        <ReactionsOverlay items={reactions.floating} onExpire={reactions.expire} />
        <ChatToasts
          toasts={notifications.toasts}
          onOpen={() => setPanel('chat')}
          onExpire={notifications.dismissToast}
        />
        {panel && (
          <aside
            aria-label={TAB_TITLE[panel]}
            className="absolute inset-0 z-10 flex flex-col border-room-border bg-room sm:left-auto sm:w-96 sm:border-l lg:static lg:w-96"
          >
            <div className="flex h-12 shrink-0 items-center gap-1 border-b border-room-border px-2">
              <div role="tablist" aria-label="Боковая панель" className="flex flex-1 gap-1">
                {tabs.map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    id={`tab-${t}`}
                    aria-selected={panel === t}
                    aria-controls="side-panel"
                    onClick={() => setPanel(t)}
                    className={cn(
                      'h-8 rounded-md px-3 text-sm text-room-muted transition-colors hover:text-room-foreground',
                      panel === t && 'bg-room-surface text-room-foreground',
                    )}
                  >
                    {TAB_TITLE[t]}
                    {t === 'participants' && ` · ${people.length}`}
                  </button>
                ))}
              </div>
              <Button
                variant="room"
                size="icon"
                className="size-8 bg-transparent"
                onClick={() => setPanel(null)}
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
              {panel === 'participants' && (
                <ParticipantsPanel
                  participants={people}
                  canModerate={isOrganizer}
                  onMute={(id) =>
                    ask({
                      kind: 'mute_audio',
                      identity: id,
                      name: people.find((p) => p.id === id)?.name ?? 'участник',
                    })
                  }
                  onMuteCamera={(id) =>
                    ask({
                      kind: 'mute_video',
                      identity: id,
                      name: people.find((p) => p.id === id)?.name ?? 'участник',
                    })
                  }
                  onRemove={(id) =>
                    ask({
                      kind: 'remove',
                      identity: id,
                      name: people.find((p) => p.id === id)?.name ?? 'участник',
                    })
                  }
                />
              )}
              {panel === 'emotions' &&
                (realEmotions ? (
                  <LiveEmotionPanel key={meeting.id} {...emotions} />
                ) : (
                  <div className="flex flex-col gap-4">
                    <p
                      role="note"
                      className="rounded-md border border-signal/50 bg-signal/10 px-3 py-2 text-xs"
                    >
                      {EMOTIONS_MOCK_NOTICE}
                    </p>
                    <EmotionPanel participants={mockEmotionSnapshot(people)} elapsed={elapsed} />
                  </div>
                ))}
              {panel === 'chat' && (
                <ChatPanel
                  messages={roomChat.messages.map((m) => ({
                    id: m.id,
                    author: m.from === selfIdentity ? 'Вы' : m.name,
                    text: m.text,
                    at: clock(m.at),
                  }))}
                  onSend={(text) => {
                    setChatError(false);
                    chat.send(text).catch(() => setChatError(true));
                  }}
                />
              )}
            </div>
          </aside>
        )}

        {consent.notice && (
          <ConfirmDialog
            title="Обновилось уведомление об анализе эмоций"
            text={consent.notice}
            confirmLabel="Разрешаю анализ"
            confirmVariant="default"
            busy={consent.pending}
            error={consent.error}
            onCancel={consent.dismissNotice}
            onConfirm={() => void consent.acceptNotice()}
          />
        )}
        {pending && (
          <ConfirmDialog
            {...confirmText(pending)}
            busy={mutation.isPending}
            error={
              mutation.isError ? meetingErrorMessage(mutation.error, 'выполнить действие') : null
            }
            onCancel={cancel}
            onConfirm={confirm}
          />
        )}
      </div>

      <RoomAudioRenderer />
      <ControlBar
        isOrganizer={isOrganizer}
        analysisEnabled={analysisOn}
        micOn={isMicrophoneEnabled}
        cameraOn={isCameraEnabled}
        consent={consent.consent}
        panel={panel}
        devicesPanel={<DevicesPanel />}
        reactions={{
          onPick: (emoji) => void reactions.send(emoji),
          blockedUntil: reactions.blockedUntil,
          tooFrequent: reactions.tooFrequent,
        }}
        onToggleMic={() => void toggle('mic')}
        onToggleCamera={() => void toggle('camera')}
        onToggleConsent={() => void consent.toggle()}
        unreadChat={notifications.unread}
        onTogglePanel={(tab) => setPanel((current) => (current === tab ? null : tab))}
        onLeave={() => {
          onLeaveRequested();
          // явный выход: история чата и состояние устройств этой вкладки больше не нужны
          clearRoomState(meeting.id);
          void room.disconnect();
        }}
        onEnd={isOrganizer ? () => ask({ kind: 'end' }) : undefined}
      />
    </>
  );
}
