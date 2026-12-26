import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectionError, DisconnectReason } from 'livekit-client';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';

import type { RoomEntry } from '@/shared/lib/room-entry';

import { LiveKitRoomView } from './LiveKitRoomView';

// Само видео не нужно: проверяются экраны после выхода из комнаты. Подмена LiveKitRoom отдает наружу
// обработчики, чтобы тест мог «подключить» и «отключить» комнату по причине.
const handlers: {
  connectOptions?: { peerConnectionTimeout: number };
  video?: boolean;
  audio?: boolean;
  onConnected?: () => void;
  onDisconnected?: (reason?: DisconnectReason) => void;
  onError?: (error: Error) => void;
} = {};

vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: (props: typeof handlers & { children: ReactNode }) => {
    Object.assign(handlers, props);
    return <div data-testid="room">{props.children}</div>;
  },
}));
vi.mock('./RoomShell', () => ({
  RoomShell: ({ onLeaveRequested }: { onLeaveRequested: () => void }) => (
    <button onClick={onLeaveRequested}>Выйти</button>
  ),
}));

const meeting = { id: 'm-1', title: 'Планерка', analysis_enabled: true };
const guest: RoomEntry = {
  role: 'guest',
  displayName: 'Анна',
  consent: 'granted',
  cameraOn: true,
  micOn: true,
  inviteCode: 'abcd234567',
};
const organizer: RoomEntry = { ...guest, role: 'organizer', inviteCode: undefined };

function renderView(
  entry: RoomEntry,
  attemptKind: 'first' | 'reload' | 'retry' = 'first',
  onReconnect = vi.fn(),
  url = 'ws://x',
  View = LiveKitRoomView,
) {
  return render(
    <MemoryRouter>
      <View
        meeting={meeting}
        entry={entry}
        connection={{ url, token: 't' }}
        onReconnect={onReconnect}
        attemptKind={attemptKind}
      />
    </MemoryRouter>,
  );
}

/** Комната подключилась, затем отключилась по причине. */
function disconnectWith(reason: DisconnectReason) {
  act(() => handlers.onConnected?.());
  act(() => handlers.onDisconnected?.(reason));
}

function leaveMeeting() {
  act(() => handlers.onConnected?.());
  fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
  act(() => handlers.onDisconnected?.(DisconnectReason.CLIENT_INITIATED));
}

const links = () =>
  screen.queryAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);

describe('микрофон и камера после обновления страницы', () => {
  beforeEach(() => sessionStorage.clear());

  it('первый вход – значения из лобби; дальше последнее сохраненное состояние вкладки', () => {
    const { unmount } = renderView({ ...guest, micOn: true, cameraOn: false });
    expect([handlers.audio, handlers.video]).toEqual([true, false]);
    unmount();

    sessionStorage.setItem('vks.room.devices.m-1', '{"mic":false,"camera":true}');
    renderView({ ...guest, micOn: true, cameraOn: false });
    expect([handlers.audio, handlers.video]).toEqual([false, true]);
  });

  it.each([
    ['завершение встречи', DisconnectReason.ROOM_DELETED],
    ['удаление участника', DisconnectReason.PARTICIPANT_REMOVED],
  ])('%s очищает сохраненное состояние', (_name, reason) => {
    sessionStorage.setItem('vks.room.devices.m-1', '{"mic":false,"camera":true}');
    sessionStorage.setItem('vks.room.chat.m-1', '[]');
    renderView(guest);
    disconnectWith(reason);
    expect(sessionStorage.length).toBe(0);
  });

  it('отключение по инициативе клиента (в том числе при обновлении страницы, beforeunload) состояние сохраняет', () => {
    sessionStorage.setItem('vks.room.devices.m-1', '{"mic":false,"camera":true}');
    sessionStorage.setItem('vks.room.chat.m-1', '[]');
    renderView(guest);
    disconnectWith(DisconnectReason.CLIENT_INITIATED);
    expect(screen.getByTestId('room')).toBeVisible();
    expect(screen.queryByText('Вы вышли из встречи')).not.toBeInTheDocument();
    expect(sessionStorage.length).toBe(2);
  });

  it('обрыв связи оставляет состояние для «Подключиться снова»', () => {
    sessionStorage.setItem('vks.room.devices.m-1', '{"mic":false,"camera":true}');
    renderView(guest);
    act(() => handlers.onError?.(ConnectionError.serverUnreachable('нет сервера')));
    expect(sessionStorage.getItem('vks.room.devices.m-1')).not.toBeNull();
  });
});

describe('ожидание первого подключения', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['first', 'wss://vks.example.org', 85_000],
    ['reload', 'wss://vks.example.org', 85_000],
    ['retry', 'wss://vks.example.org', 85_000],
    ['first', 'ws://localhost:7880', 20_000],
  ] as const)('настройки Funnel при %s на %s', async (kind, url, deadline) => {
    // Параметры подключения читаются при загрузке модуля.
    vi.stubEnv('VITE_LIVEKIT_CONNECT_TIMEOUT_MS', '40000');
    vi.resetModules();
    try {
      const { LiveKitRoomView: configuredView } = await import('./LiveKitRoomView');
      const entry = { ...guest, cameraOn: false, micOn: false };
      renderView(entry, kind, vi.fn(), url, configuredView);
      expect(handlers.connectOptions).toEqual(
        deadline === 20_000
          ? { peerConnectionTimeout: 5000 }
          : { websocketTimeout: 40_000, peerConnectionTimeout: 40_000 },
      );
      act(() => vi.advanceTimersByTime(deadline - 1));
      expect(screen.getByTestId('room')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByText(/CONNECT_TIMEOUT/)).toBeVisible();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it.each([
    ['ws://127.0.0.1:7880', 'reload', guest, 5000],
    ['ws://localhost:7880', 'reload', guest, 5000],
    ['ws://localhost:7880', 'first', guest, undefined],
    ['ws://localhost:7880', 'first', organizer, 5000],
    ['ws://localhost:7880', 'retry', organizer, undefined],
    ['wss://localhost.example.org', 'reload', guest, undefined],
    ['wss://localhost.example.org', 'first', organizer, undefined],
  ] as const)(
    'таймаут при подключении к %s, попытка %s, случай %#',
    (url, kind, entry, timeout) => {
      renderView(entry, kind, vi.fn(), url);
      expect(handlers.connectOptions?.peerConnectionTimeout).toBe(timeout);
    },
  );

  it.each([
    ['first', 'ws://localhost:7880', 1],
    ['retry', 'ws://localhost:7880', 0],
    ['first', 'wss://vks.example.org', 0],
  ] as const)(
    'таймаут организатора при входе %s на %s вызывает %i повторов',
    (kind, url, count) => {
      const reconnect = vi.fn();
      renderView(organizer, kind, reconnect, url);
      act(() => handlers.onError?.(ConnectionError.internal('could not establish pc connection')));
      act(() => vi.advanceTimersByTime(25_000));
      expect(reconnect).toHaveBeenCalledTimes(count);
    },
  );

  it('повторяет первый локальный вход гостя без устройств без запроса камеры и микрофона', () => {
    const reconnect = vi.fn();
    renderView(
      { ...guest, cameraOn: false, micOn: false },
      'first',
      reconnect,
      'ws://localhost:7880',
    );
    expect(handlers.audio).toBe(false);
    expect(handlers.video).toBe(false);
    expect(handlers.connectOptions?.peerConnectionTimeout).toBe(5000);
    act(() => handlers.onError?.(ConnectionError.internal('could not establish pc connection')));
    act(() => vi.advanceTimersByTime(25_000));
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it('при повторном таймауте даёт гостю открыть приглашение и скопировать только его адрес', async () => {
    const reconnect = vi.fn();
    renderView(
      { ...guest, cameraOn: false, micOn: false },
      'retry',
      reconnect,
      'ws://localhost:7880',
    );
    act(() => handlers.onError?.(ConnectionError.internal('could not establish pc connection')));
    act(() => vi.advanceTimersByTime(25_000));
    expect(reconnect).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'К приглашению' })).toHaveAttribute(
      'href',
      '/j/abcd234567',
    );
    vi.useRealTimers();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Копировать приглашение' }));
    await expect(navigator.clipboard.readText()).resolves.toBe(
      window.location.origin + '/j/abcd234567',
    );
  });

  it('до первого подключения видны заголовок и отмена, после подключения они исчезают', () => {
    renderView(guest);
    expect(screen.getByRole('heading', { name: 'Входим во встречу…' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Отмена' })).toHaveAttribute('href', '/');
    act(() => handlers.onConnected?.());
    expect(screen.queryByText('Входим во встречу…')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Отмена' })).not.toBeInTheDocument();
  });

  it('через 20 секунд без подключения предлагает повторить вход', () => {
    renderView(guest);
    act(() => vi.advanceTimersByTime(20_000));
    expect(
      screen.getByRole('heading', { name: 'Не удалось подключиться к встрече' }),
    ).toBeVisible();
    expect(screen.getByText(/CONNECT_TIMEOUT/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Подключиться снова' })).toBeVisible();
  });

  it('таймер не заменяет причину ранней ошибки, текст SDK не выводится', () => {
    renderView(guest);
    act(() => handlers.onError?.(ConnectionError.serverUnreachable('служебные данные')));
    act(() => vi.advanceTimersByTime(21_000));
    expect(screen.getByText(/ServerUnreachable/)).toBeVisible();
    expect(screen.queryByText(/служебные данные/)).not.toBeInTheDocument();
  });

  it('уточняет UNKNOWN_REASON по ошибке подключения LiveKit', () => {
    renderView(guest);
    act(() => handlers.onDisconnected?.(DisconnectReason.UNKNOWN_REASON));
    act(() => handlers.onError?.(ConnectionError.internal('could not establish pc connection')));
    expect(screen.getByText(/WEBRTC_TIMEOUT/)).toBeVisible();
    expect(screen.queryByText(/UNKNOWN_REASON/)).not.toBeInTheDocument();
  });

  it('после обновления вкладки при таймауте WebRTC запрашивает новое подключение', () => {
    const reconnect = vi.fn();
    renderView(guest, 'reload', reconnect);
    act(() => handlers.onDisconnected?.(DisconnectReason.UNKNOWN_REASON));
    act(() => handlers.onError?.(ConnectionError.internal('could not establish pc connection')));
    expect(screen.getByRole('heading', { name: /Восстанавливаем соединение/ })).toBeVisible();
    act(() => vi.advanceTimersByTime(25_000));
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it('не возвращает удалённого гостя при запоздалой ошибке транспорта', () => {
    const reconnect = vi.fn();
    renderView(guest, 'reload', reconnect);
    act(() => handlers.onDisconnected?.(DisconnectReason.PARTICIPANT_REMOVED));
    act(() => handlers.onError?.(ConnectionError.internal('could not establish pc connection')));
    act(() => vi.advanceTimersByTime(25_000));
    expect(reconnect).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Вас удалили из встречи' })).toBeVisible();
  });

  it('после удаления таймер не предлагает повторный вход', () => {
    renderView(guest);
    disconnectWith(DisconnectReason.PARTICIPANT_REMOVED);
    act(() => vi.advanceTimersByTime(21_000));
    expect(screen.getByRole('heading', { name: 'Вас удалили из встречи' })).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('выход из комнаты: у каждого экрана есть выход наружу', () => {
  it('«Вы вышли»: «Вернуться во встречу» и выход – «К встречам» организатору', () => {
    renderView(organizer);
    leaveMeeting();
    expect(screen.getByRole('heading', { name: 'Вы вышли из встречи' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Вернуться во встречу' })).toBeVisible();
    expect(links()).toEqual([['К встречам', '/meetings']]);
  });

  it('«Вы вышли»: гостю – «На главную»', () => {
    renderView(guest);
    leaveMeeting();
    expect(screen.getByRole('button', { name: 'Вернуться во встречу' })).toBeVisible();
    expect(links()).toEqual([['На главную', '/']]);
  });

  it('«Соединение потеряно»: «Подключиться снова» и выход рядом', () => {
    renderView(guest);
    act(() => handlers.onConnected?.());
    act(() => handlers.onError?.(ConnectionError.serverUnreachable('нет сервера')));
    expect(screen.getByRole('heading', { name: 'Соединение потеряно' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Подключиться снова' })).toBeVisible();
    expect(links()).toEqual([['На главную', '/']]);
  });

  it.each([
    ['Вас удалили из встречи', DisconnectReason.PARTICIPANT_REMOVED],
    ['Вы вошли с другого устройства', DisconnectReason.DUPLICATE_IDENTITY],
  ])('«%s»: одна кнопка выхода без дубля', (title, reason) => {
    renderView(organizer);
    disconnectWith(reason);
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
    expect(links()).toEqual([['К встречам', '/meetings']]);
  });

  it('«Встреча завершена»: организатору «К карточке встречи», гостю «На главную» – по одной кнопке', () => {
    const { unmount } = renderView(organizer);
    disconnectWith(DisconnectReason.ROOM_DELETED);
    expect(links()).toEqual([['К карточке встречи', '/meetings/m-1']]);
    unmount();

    renderView(guest);
    disconnectWith(DisconnectReason.ROOM_DELETED);
    expect(screen.getByRole('heading', { name: 'Встреча завершена' })).toBeVisible();
    expect(links()).toEqual([['На главную', '/']]);
  });
});
