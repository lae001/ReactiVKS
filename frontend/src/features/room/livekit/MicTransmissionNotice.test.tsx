import { act, fireEvent, render, screen } from '@testing-library/react';

import { MicTransmissionNotice } from './MicTransmissionNotice';

function setup() {
  const track = {
    getSenderStats: vi.fn().mockResolvedValue({ packetsSent: 0 }),
    restartTrack: vi.fn().mockResolvedValue(undefined),
    isMuted: false,
    isUpstreamPaused: false,
  };
  const { unmount } = render(<MicTransmissionNotice track={track} />);
  return { track, unmount };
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
});
