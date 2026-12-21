import '@livekit/components-styles';

import { LiveKitRoom } from '@livekit/components-react';
import { type DisconnectReason, type RoomOptions } from 'livekit-client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

import { usePageScrollLock } from '@/shared/hooks/use-page-scroll-lock';
import { paths } from '@/shared/config/routes';
import { loadDevicePrefs } from '@/shared/lib/device-prefs';
import { parseInviteCode } from '@/shared/lib/invite';
import type { RoomEntry } from '@/shared/lib/room-entry';
import { Button } from '@/shared/ui/button';
import { CopyLinkButton } from '@/shared/ui/copy-link-button';

import { RoomLoading } from '../RoomLoading';
import { RoomMessage } from '../RoomMessage';

import {
  connectionErrorDetail,
  describeDisconnect,
  isConnectionLost,
  type RoomEnd,
  roomEndText,
} from './disconnect';
import { exitLink } from './exit-link';
import { deviceFailureText } from './notice';
import { clearRoomState, loadDevices } from './room-state';
import { RoomShell } from './RoomShell';

/** Сколько ждать подключения, прежде чем считать, что оно не состоялось (страховка от «вечного» ожидания) */
const CONNECT_WATCHDOG_MS = 20_000;

// На локальном стенде быстрее переходим к повторному входу при зависании ICE.
const LOCAL_FIRST_ATTEMPT_OPTIONS = { peerConnectionTimeout: 5_000 };

const configuredConnectTimeout = Number(import.meta.env.VITE_LIVEKIT_CONNECT_TIMEOUT_MS);
const EXTENDED_CONNECT_OPTIONS =
  Number.isSafeInteger(configuredConnectTimeout) && configuredConnectTimeout > 0
    ? {
        websocketTimeout: configuredConnectTimeout,
        peerConnectionTimeout: configuredConnectTimeout,
      }
    : undefined;
// Сигнализация и установление WebRTC идут последовательно.
const EXTENDED_WATCHDOG_MS = EXTENDED_CONNECT_OPTIONS
  ? Math.max(CONNECT_WATCHDOG_MS, configuredConnectTimeout * 2 + 5_000)
  : CONNECT_WATCHDOG_MS;

export interface RoomConnection {
  url: string;
  token: string;
}

export interface LiveKitMeeting {
  id: string;
  title: string;
  analysis_enabled: boolean;
  invite_url?: string;
  invite_code?: string;
  /** Начало встречи (есть у организатора; у гостя по контракту его нет – см. meeting-timer.ts) */
  started_at?: string | null;
}

/**
 * Комната на LiveKit (UC-4): подключение по токену и адресу из слоя API, галерея, панель управления
 * на хуках LiveKit, состав участников из самого LiveKit. Обрыв, удаление и конец встречи –
 * отдельные экраны. Токен меняется только при повторном подключении (`onReconnect`).
 */
export function LiveKitRoomView({
  meeting,
  entry,
  connection,
  onReconnect,
  attemptKind,
}: {
  meeting: LiveKitMeeting;
  entry: RoomEntry;
  connection: RoomConnection;
  /** Запросить новый токен (rejoin или вход организатора) для «Подключиться снова» */
  onReconnect: () => void;
  attemptKind: 'first' | 'reload' | 'retry';
}) {
  const [end, setEnd] = useState<RoomEnd | null>(null);
  // Комната на весь экран: страница под ней не прокручивается (на экранах выхода прокрутка возвращается)
  usePageScrollLock(end === null);
  const [deviceNotice, setDeviceNotice] = useState<string | null>(null);

  // Последнее состояние микрофона и камеры этой вкладки: после обновления страницы выключенное остается выключенным.
  // Первый вход берет значения из лобби (entry); запись обновляет RoomShell при каждом переключении.
  const devices = useMemo(
    () => loadDevices(meeting.id) ?? { mic: entry.micOn, camera: entry.cameraOn },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- читаем при входе и при новом подключении (токене)
    [meeting.id, connection.token],
  );

  // Подключалась ли комната: отмену попытки (StrictMode, смена токена) нельзя путать с обрывом связи
  const connected = useRef(false);
  // События SDK читают ref синхронно, интерфейс открываем один раз даже при переподключении.
  const [entered, setEntered] = useState(false);
  const leaveRequested = useRef(false);
  // На localhost повторяем первый вход один раз, в том числе у гостя без устройств.
  const localServer = /^wss?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(connection.url);
  const retryOnTimeout =
    attemptKind === 'reload' ||
    (attemptKind === 'first' &&
      localServer &&
      (entry.role === 'organizer' || (!devices.camera && !devices.mic)));
  const shortLocalAttempt = localServer && retryOnTimeout;
  const watchdogMs = shortLocalAttempt ? CONNECT_WATCHDOG_MS : EXTENDED_WATCHDOG_MS;
  useEffect(() => {
    if (end) return;
    const timer = window.setTimeout(() => {
      if (!connected.current) {
        setEnd((prev) => prev ?? { kind: 'connect_failed', detail: 'CONNECT_TIMEOUT' });
      }
    }, watchdogMs);
    return () => window.clearTimeout(timer);
  }, [connection.token, end, watchdogMs]);

  const retrying =
    retryOnTimeout && end?.kind === 'connect_failed' && end.detail === 'WEBRTC_TIMEOUT';
  useEffect(() => {
    if (!retrying) return;
    const timer = window.setTimeout(onReconnect, 1000);
    return () => window.clearTimeout(timer);
  }, [retrying, onReconnect]);

  // Выбор из лобби: те же устройства, что гость проверял перед входом
  const options = useMemo<RoomOptions>(() => {
    const prefs = loadDevicePrefs();
    return {
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: prefs.micId ? { deviceId: prefs.micId } : undefined,
      videoCaptureDefaults: prefs.cameraId ? { deviceId: prefs.cameraId } : undefined,
      audioOutput: prefs.speakerId ? { deviceId: prefs.speakerId } : undefined,
    };
  }, []);

  if (end) {
    const { title, text, detail } = roomEndText(end, meeting.title);
    const exit = exitLink(entry);
    // В другом браузере можно открыть только приглашение. Адрес комнаты требует сессии этой вкладки.
    const code =
      end.kind === 'connect_failed' &&
      end.detail === 'WEBRTC_TIMEOUT' &&
      entry.role === 'guest' &&
      entry.inviteCode
        ? parseInviteCode(entry.inviteCode)
        : null;
    const invitePath = code ? paths.join(code) : undefined;
    // главная кнопка уже ведет наружу (удален, завершена, вошли с другого устройства) – вторую не дублируем
    const primaryLeaves =
      end.kind === 'removed' || end.kind === 'duplicate' || end.kind === 'meeting_ended';
    const exitButton = (
      <Button asChild variant="room">
        <Link to={exit.to}>{exit.label}</Link>
      </Button>
    );
    if (retrying) {
      return (
        <RoomMessage
          title="Восстанавливаем соединение…"
          text="Не удалось установить медиасоединение. Пробуем подключиться ещё раз."
          action={exitButton}
        />
      );
    }
    return (
      <RoomMessage
        title={title}
        text={
          invitePath
            ? 'Не удалось установить связь для звука и видео. Попробуйте подключиться снова или скопируйте приглашение и откройте его в другом браузере.'
            : text
        }
        detail={detail}
        action={
          end.kind === 'lost' || end.kind === 'connect_failed' || end.kind === 'left' ? (
            <Button variant="room" onClick={onReconnect}>
              {end.kind === 'left' ? 'Вернуться во встречу' : 'Подключиться снова'}
            </Button>
          ) : end.kind === 'meeting_ended' && entry.role === 'organizer' ? (
            <Button asChild variant="room">
              <Link to={paths.meeting(meeting.id)}>К карточке встречи</Link>
            </Button>
          ) : (
            exitButton
          )
        }
        secondary={
          invitePath ? (
            <>
              <CopyLinkButton
                url={new URL(invitePath, window.location.origin).href}
                variant="room"
                label="Копировать приглашение"
              />
              <Button asChild variant="room">
                <Link to={invitePath}>К приглашению</Link>
              </Button>
            </>
          ) : primaryLeaves ? undefined : (
            exitButton
          )
        }
      />
    );
  }

  const room = (
    <LiveKitRoom
      key={connection.token}
      serverUrl={connection.url}
      token={connection.token}
      connect
      connectOptions={shortLocalAttempt ? LOCAL_FIRST_ATTEMPT_OPTIONS : EXTENDED_CONNECT_OPTIONS}
      video={devices.camera}
      audio={devices.mic}
      options={options}
      onConnected={() => {
        connected.current = true;
        setEntered(true);
      }}
      onDisconnected={(reason?: DisconnectReason) => {
        const next = describeDisconnect(reason, leaveRequested.current);
        if (!next) return;
        const wasConnected = connected.current;
        connected.current = false;
        if (next.kind === 'meeting_ended' || next.kind === 'removed') clearRoomState(meeting.id);
        if (!wasConnected && next.kind === 'lost') {
          setEnd((prev) => prev ?? { kind: 'connect_failed', detail: next.detail });
        } else {
          setEnd(next);
        }
      }}
      onError={(error) => {
        // отказ камеры или микрофона – не обрыв: встреча идет, причину показывает onMediaDeviceFailure
        if (isConnectionLost(error)) {
          const kind = connected.current ? 'lost' : 'connect_failed';
          const detail = connectionErrorDetail(error);
          setEnd((prev) => {
            if (
              prev?.kind === 'connect_failed' &&
              (!prev.detail || prev.detail === 'UNKNOWN_REASON')
            ) {
              return { kind: 'connect_failed', detail };
            }
            return prev ?? { kind, detail };
          });
        }
      }}
      onMediaDeviceFailure={(failure, kind) => setDeviceNotice(deviceFailureText(failure, kind))}
      // Размер – инлайном: стили LiveKit (`.lk-room-container`, без слоя) перебивают классы Tailwind.
      // Корень закреплен на всё окно (fixed + inset 0, а не 100dvh): что бы ни лежало внутри, страница
      // не прокручивается и не сдвигается программно (`clip`, а не `hidden`: у `hidden` scrollLeft можно изменить
      // фокусом); ширина и высота `auto` отменяют `100%` из стилей LiveKit.
      style={{
        position: 'fixed',
        inset: 0,
        width: 'auto',
        height: 'auto',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'clip',
      }}
      className="bg-room text-room-foreground"
      data-lk-theme="default"
    >
      <RoomShell
        entered={entered}
        meeting={meeting}
        entry={entry}
        onLeaveRequested={() => {
          leaveRequested.current = true;
        }}
        deviceNotice={deviceNotice}
        onDismissNotice={() => setDeviceNotice(null)}
        onDeviceNotice={setDeviceNotice}
      />
    </LiveKitRoom>
  );

  // SDK монтирует дочерние элементы только после создания комнаты.
  // Держим заголовок и отмену видимыми и в этот промежуток.
  return (
    <>
      {room}
      {!entered && <RoomLoading role={entry.role} />}
    </>
  );
}
