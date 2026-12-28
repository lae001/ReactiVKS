import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { apiFetch } from '@/shared/api/client';
import { LiveEmotionPanel } from './LiveEmotionPanel';
import { emptyEmotions } from './stream';
vi.mock('@/shared/api/client', () => ({ apiFetch: vi.fn() }));
afterEach(() => vi.resetAllMocks());
it('пустой поток не создаёт эмоции, отметка подтверждается сервером', async () => {
  vi.mocked(apiFetch).mockResolvedValue({ id: 'marker' });
  render(<LiveEmotionPanel meetingId="m" data={emptyEmotions()} status="Недоступно" />);
  expect(screen.getByText('Данных участников пока нет.')).toBeInTheDocument();
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Название отметки'), 'Обсуждение');
  await user.click(screen.getByRole('button', { name: 'Отметить момент' }));
  expect(apiFetch).toHaveBeenCalledWith('/api/v1/reports/m/markers', {
    method: 'POST',
    body: { label: 'Обсуждение', ts: null },
  });
  expect(await screen.findByText('Отметка сохранена в отчёте')).toBeInTheDocument();
});
it('отказ сервера сохраняет введённый текст для повтора', async () => {
  vi.mocked(apiFetch).mockRejectedValue(new Error('404'));
  render(<LiveEmotionPanel meetingId="m" data={emptyEmotions()} status="Недоступно" />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Название отметки'), 'Вопрос');
  await user.click(screen.getByRole('button', { name: 'Отметить момент' }));
  expect(await screen.findByText(/Не удалось сохранить отметку/)).toBeInTheDocument();
  expect(screen.getByLabelText('Название отметки')).toHaveValue('Вопрос');
});

it('сводка учитывает только текущие оценки, после отзыва согласия скрывается график гостя', () => {
  const data = emptyEmotions();
  data.analysis = 'active';
  const ts = new Date().toISOString();
  const person = { participant_id: 'p', display_name: 'Гость', role: 'guest' as const };
  data.participants = [
    {
      ...person,
      state: 'analyzing',
      last: { ts, dominant: 'happy', confidence: 1, p: [0, 0, 0, 1, 0, 0, 0] },
    },
  ];
  data.history.p = [
    { ts, confidence: 0.4 },
    { ts, confidence: 1 },
  ];
  const { rerender } = render(<LiveEmotionPanel meetingId="m" data={data} status="Подключено" />);
  expect(screen.getByRole('region', { name: 'Сводка встречи' })).toHaveTextContent(
    'анализируется 1',
  );
  expect(screen.getByRole('img', { name: /Уверенность.*40 %.*100 %/ })).toBeInTheDocument();
  rerender(
    <LiveEmotionPanel
      meetingId="m"
      data={{ ...data, participants: [{ ...person, state: 'no_consent', last: null }] }}
      status="Подключено"
    />,
  );
  expect(screen.getByText('Без анализа')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Сводка встречи' })).toHaveTextContent(
    'Пока нет данных для сводки',
  );
  expect(screen.queryByRole('img', { name: /Уверенность/ })).not.toBeInTheDocument();
});
