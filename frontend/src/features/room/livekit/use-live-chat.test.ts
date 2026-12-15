import { act, renderHook } from '@testing-library/react';
import { RoomEvent, type Room, type TextStreamReader } from 'livekit-client';

import { useLiveChat } from './use-live-chat';

function setup() {
  const room = {
    localParticipant: {
      identity: 'p_self',
      isLocal: true,
      sendText: vi.fn().mockResolvedValue({ id: 'm2', timestamp: 2000 }),
    },
    getParticipantByIdentity: vi.fn(),
    registerTextStreamHandler: vi.fn(),
    unregisterTextStreamHandler: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  };
  const hook = renderHook(() => useLiveChat(room as unknown as Room));
  const receive = room.registerTextStreamHandler.mock.calls[0]![1] as (
    reader: Pick<TextStreamReader, 'readAll'> & { info: { id: string; timestamp: number } },
    from: { identity: string },
  ) => Promise<void>;
  const reader = {
    info: { id: 'm1', timestamp: 1000 },
    readAll: vi.fn().mockResolvedValue('Привет'),
  };
  return { room, hook, reader, receive };
}

it('текст до появления участника сохраняет автора и получает имя без дубля', async () => {
  const { room, hook, reader, receive } = setup();
  await act(() => receive(reader, { identity: 'p_guest' }));
  expect(hook.result.current.chatMessages).toMatchObject([
    { id: 'm1', message: 'Привет', from: { identity: 'p_guest' } },
  ]);
  expect(room.on).toHaveBeenCalledWith(RoomEvent.ParticipantConnected, expect.any(Function));
  act(() => room.on.mock.calls[0]![1]({ identity: 'p_guest', name: 'Гость' }));
  expect(hook.result.current.chatMessages).toMatchObject([
    { id: 'm1', from: { identity: 'p_guest', name: 'Гость' } },
  ]);
  hook.unmount();
  expect(room.off).toHaveBeenCalledWith(RoomEvent.ParticipantConnected, room.on.mock.calls[0]![1]);
  expect(room.unregisterTextStreamHandler).toHaveBeenCalledWith('lk.chat');
});

it('не добавляет сообщения без автора и оборванные потоки', async () => {
  const { hook, reader, receive } = setup();
  await act(() => receive(reader, { identity: '' }));
  reader.readAll.mockRejectedValueOnce(new Error('offline'));
  await act(() => receive(reader, { identity: 'p_guest' }));
  expect(hook.result.current.chatMessages).toEqual([]);
});

it('показывает своё сообщение только после отправки через lk.chat', async () => {
  const { room, hook } = setup();
  room.localParticipant.sendText.mockRejectedValueOnce(new Error('offline'));
  await expect(hook.result.current.send('Ошибка')).rejects.toThrow('offline');
  expect(hook.result.current.chatMessages).toEqual([]);
  await act(() => hook.result.current.send('Ответ'));
  expect(room.localParticipant.sendText).toHaveBeenCalledWith('Ответ', { topic: 'lk.chat' });
  expect(hook.result.current.chatMessages).toMatchObject([
    { id: 'm2', message: 'Ответ', from: { isLocal: true } },
  ]);
});
