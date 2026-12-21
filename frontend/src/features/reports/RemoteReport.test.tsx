import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { apiFetch } from '@/shared/api/client';
import { getMockReport } from '@/shared/mocks/report';
import { EMOTION_LABELS } from '@/shared/config/emotions';
import { RemoteReport } from './RemoteReport';

vi.mock('@/shared/api/client', () => ({ apiFetch: vi.fn() }));
function show() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RemoteReport meetingId="tested-meeting" />
    </QueryClientProvider>,
  );
}
afterEach(() => vi.resetAllMocks());
it('ошибка сервиса не подменяется демонстрационным отчётом', async () => {
  vi.mocked(apiFetch).mockRejectedValue(new Error('503'));
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent('Отчёт недоступен');
  expect(screen.queryByText('Отчет по эмоциям')).toBeNull();
  expect(apiFetch).toHaveBeenCalledWith(
    '/api/v1/reports/tested-meeting',
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
});
it('failed показывает ошибку подготовки', async () => {
  vi.mocked(apiFetch).mockResolvedValue({ status: 'failed' });
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось сформировать');
});
it('готовый отчёт без анализируемых участников показывает отсутствие данных', async () => {
  const { report } = getMockReport('m-ended')!;
  vi.mocked(apiFetch).mockResolvedValue({
    ...report,
    model_version: null,
    summary: { ...report.summary, participants: [] },
  });
  show();
  expect(await screen.findByText('Нет данных анализа для отчёта.')).toBeInTheDocument();
  expect(screen.getByText('Вопрос о сроках')).toBeVisible();
  expect(screen.queryByText(/Модель:/)).toBeNull();
  expect(apiFetch).toHaveBeenCalledTimes(1);
});

it('готовый контракт отображает реальные поля ответа, графики и отметки', async () => {
  const fixture = getMockReport('m-ended')!;
  vi.mocked(apiFetch).mockImplementation(async (path) =>
    path.endsWith('/series')
      ? {
          resolution: '5s',
          labels: EMOTION_LABELS,
          series: [
            {
              participant_id: fixture.report.summary.participants[0]!.participant_id,
              points: fixture.series.points,
            },
          ],
        }
      : { ...fixture.report, meeting_id: 'tested-meeting' },
  );
  show();
  expect(await screen.findByRole('heading', { name: 'Отчет по эмоциям' })).toBeInTheDocument();
  expect(await screen.findByRole('img', { name: /График вероятностей/ })).toBeInTheDocument();
  expect(screen.getByText(/Модель:/)).toHaveTextContent(`Модель: ${fixture.report.model_version}.`);
  expect(screen.getByText('Вопрос о сроках')).toBeInTheDocument();
});

it('несколько рядов не дублируют сводку отчёта', async () => {
  const fixture = getMockReport('m-ended')!;
  vi.mocked(apiFetch).mockImplementation(async (path) =>
    path.endsWith('/series')
      ? {
          resolution: '5s',
          labels: EMOTION_LABELS,
          series: fixture.report.summary.participants.slice(0, 2).map((participant) => ({
            participant_id: participant.participant_id,
            points: fixture.series.points,
          })),
        }
      : fixture.report,
  );
  show();
  await screen.findByRole('combobox', { name: 'Ряд участника' });
  expect(screen.getAllByRole('heading', { name: 'Отчет по эмоциям' })).toHaveLength(1);
  expect(screen.getAllByRole('option')).toHaveLength(2);
});

it('ручные отметки видны, когда сервер сохранил отсчёты без распознанных лиц', async () => {
  const { report, series } = getMockReport('m-ended')!;
  const distribution = Object.fromEntries(EMOTION_LABELS.map((label) => [label, 0]));
  const participant = report.summary.participants[0]!;
  vi.mocked(apiFetch).mockImplementation(async (path) =>
    path.endsWith('/series')
      ? {
          resolution: '5s',
          labels: EMOTION_LABELS,
          series: [
            {
              participant_id: participant.participant_id,
              points: series.points.map((point) => ({ ...point, p: null })),
            },
          ],
        }
      : {
          ...report,
          summary: {
            ...report.summary,
            overall: { ...report.summary.overall, distribution, negative_share: 0 },
            participants: [{ ...participant, distribution: null, dominant: null }],
          },
        },
  );
  show();
  expect(await screen.findByText('Вопрос о сроках')).toBeVisible();
  expect(screen.getByText('Нет данных для распределения.')).toBeVisible();
  expect(await screen.findByText('В выбранном ряду нет оценок эмоций.')).toBeVisible();
  expect(screen.queryByRole('img', { name: /График вероятностей/ })).toBeNull();
});

it('сбой рядов оставляет сводку и отметки доступными', async () => {
  const { report } = getMockReport('m-ended')!;
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    if (path.endsWith('/series')) throw new Error('503');
    return report;
  });
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить временные ряды');
  expect(screen.getByText('Вопрос о сроках')).toBeVisible();
  vi.mocked(apiFetch).mockResolvedValueOnce({
    labels: EMOTION_LABELS,
    resolution: '5s',
    series: [],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('Временных рядов нет.')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Вопрос о сроках')).toBeVisible();
  expect(apiFetch).toHaveBeenLastCalledWith(
    '/api/v1/reports/tested-meeting/series',
    expect.anything(),
  );
});
