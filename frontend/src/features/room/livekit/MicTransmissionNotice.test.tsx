import { act, fireEvent, render, screen } from '@testing-library/react';
import { TrackEvent } from 'livekit-client';

import { MicTransmissionNotice } from './MicTransmissionNotice';

function setup() {
  const events = new EventTarget();
  const track = {
    mediaStreamTrack: { id: 'mic-1', muted: false },
    on: events.addEventListener.bind(events),
    off: events.removeEventListener.bind(events),
    getSenderStats: vi.fn().mockResolvedValue({ packetsSent: 0 }),
    restartTrack: vi.fn().mockResolvedValue(undefined),
    isMuted: false,
    isUpstreamPaused: false,
  };
  const { unmount } = render(<MicTransmissionNotice track={track} />);
  const emit = (event: TrackEvent) =>
    act(() => {
      events.dispatchEvent(new Event(event));
    });
  return { track, unmount, emit };
}
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

describe('проверка передачи микрофона', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('показывает предупреждение только после двух нулевых замеров, перезапуск только по кнопке', async () => {
    const { track } = setup();
    await advance(5000);
    expect(screen.queryByRole('alert')).toBeNull();
    await advance(3000);
    expect(screen.getByRole('alert')).toHaveTextContent('звук не передаётся');
    expect(track.restartTrack).not.toHaveBeenCalled();
    track.getSenderStats.mockResolvedValue({ packetsSent: 4 });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Перезапустить микрофон' }));
    });
    expect(track.restartTrack).toHaveBeenCalledOnce();
    await advance(9000);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['isMuted', 'isUpstreamPaused'] as const)('нет проверки при %s', async (key) => {
    const { track } = setup();
    track[key] = true;
    await advance(9000);
    expect(track.getSenderStats).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('тишина при ненулевом числе пакетов и недоступная статистика не считаются сбоем', async () => {
    const { track, unmount } = setup();
    track.getSenderStats.mockResolvedValue({ packetsSent: 1, audioLevel: 0 });
    await advance(9000);
    expect(screen.queryByRole('alert')).toBeNull();
    unmount();
    setup().track.getSenderStats.mockRejectedValue(new Error('нет статистики'));
    await advance(9000);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('если поток восстановился, убирает предупреждение и прекращает опрос', async () => {
    const { track } = setup();
    await advance(8000);
    expect(screen.getByRole('alert')).toBeVisible();
    track.getSenderStats.mockResolvedValue({ packetsSent: 12 });
    await advance(12000);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(track.getSenderStats).toHaveBeenCalledTimes(3);
  });

  it('при отказе в доступе оставляет ручной повтор без дополнительных запросов', async () => {
    const { track } = setup();
    track.restartTrack.mockRejectedValue(new Error('отказ'));
    await advance(8000);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Перезапустить микрофон' }));
    });
    await advance(20000);
    expect(track.restartTrack).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert')).toHaveTextContent('Проверьте доступ');
    fireEvent.click(screen.getByRole('button', { name: 'Скрыть' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('после пропуска статистики ждёт два новых последовательных нуля', async () => {
    const { track } = setup();
    track.getSenderStats.mockResolvedValueOnce({ packetsSent: 0 }).mockResolvedValueOnce(undefined);
    await advance(11000);
    expect(screen.queryByRole('alert')).toBeNull();
    await advance(3000);
    expect(screen.getByRole('alert')).toBeVisible();
  });

  it('при отсутствии статистики ограничивает число проверок', async () => {
    const { track } = setup();
    track.getSenderStats.mockRejectedValue(new Error('нет статистики'));
    await advance(60000);
    expect(track.getSenderStats).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('при блокировке браузером заменяет неработающую кнопку и проверяет звук после возврата', async () => {
    const { track, emit } = setup();
    await advance(8000);
    expect(screen.getByText('Перезапустить микрофон')).toBeVisible();
    track.isUpstreamPaused = true;
    track.mediaStreamTrack.muted = true;
    emit(TrackEvent.UpstreamPaused);
    expect(screen.getByRole('alert')).toHaveTextContent('Браузер приостановил микрофон');
    expect(screen.queryByText('Перезапустить микрофон')).toBeNull();
    await advance(10000);
    expect(track.getSenderStats).toHaveBeenCalledTimes(2);
    track.isUpstreamPaused = false;
    track.mediaStreamTrack.muted = false;
    emit(TrackEvent.UpstreamResumed);
    expect(screen.queryByRole('alert')).toBeNull();
    await advance(8000);
    expect(screen.getByText('Перезапустить микрофон')).toBeVisible();
    expect(track.restartTrack).not.toHaveBeenCalled();
  });

  it('после смены устройства проверяет новую дорожку, даже если первая работала', async () => {
    const { track, emit } = setup();
    track.getSenderStats.mockResolvedValueOnce({ packetsSent: 42 });
    await advance(5000);
    track.mediaStreamTrack = { id: 'mic-2', muted: false };
    emit(TrackEvent.Restarted);
    await advance(8000);
    expect(screen.getByText('Перезапустить микрофон')).toBeVisible();
  });
});
