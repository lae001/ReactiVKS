import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/shared/api/client';
import type { Report, SeriesPoint } from '@/shared/api/types';
import { EMOTION_LABELS } from '@/shared/config/emotions';
import { Button } from '@/shared/ui/button';
import { MeetingReport } from './MeetingReport';
import { ReportExport } from './ReportExport';

export interface ReportSeries {
  resolution: '1s' | '5s' | '30s';
  labels: string[];
  series: { participant_id: string; points: SeriesPoint[] }[];
}

/** Ряды участников сохраняются отдельно: усреднение без количества samples исказило бы результат. */
export function RemoteReport({ meetingId }: { meetingId: string }) {
  const [selectedId, setSelectedId] = useState('');
  const report = useQuery({
    queryKey: ['report', meetingId],
    queryFn: ({ signal }) => apiFetch<Report>(`/api/v1/reports/${meetingId}`, { signal }),
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? 3000 : false),
  });
  const hasSamples =
    report.data?.summary?.participants.some((p) => p.analyzed_seconds > 0) ?? false;
  const series = useQuery({
    queryKey: ['report-series', meetingId],
    queryFn: ({ signal }) =>
      apiFetch<ReportSeries>(`/api/v1/reports/${meetingId}/series`, { signal }),
    enabled: report.data?.status === 'ready' && hasSamples,
    retry: false,
  });
  function content() {
    if (report.isError)
      return (
        <div role="alert">
          Отчёт недоступен: нет данных, доступа или связи с сервисом.{' '}
          <Button onClick={() => void report.refetch()}>Повторить</Button>
        </div>
      );
    if (!report.data || report.data.status === 'pending')
      return <p role="status">Отчёт готовится…</p>;
    if (report.data.status === 'failed') return <p role="alert">Не удалось сформировать отчёт.</p>;
    if (!report.data.summary) return <p>Нет данных анализа для отчёта.</p>;

    let timelineStatus;
    if (!hasSamples) {
      timelineStatus = <p>Нет данных анализа для отчёта.</p>;
    } else if (series.isError) {
      timelineStatus = (
        <div role="alert">
          Не удалось загрузить временные ряды.{' '}
          <Button onClick={() => void series.refetch()}>Повторить</Button>
        </div>
      );
    } else if (!series.data) {
      timelineStatus = <p role="status">Загружаем графики…</p>;
    } else if (series.data.labels.join() !== EMOTION_LABELS.join()) {
      timelineStatus = <p role="alert">Формат классов эмоций несовместим.</p>;
    } else if (!series.data.series.length) {
      timelineStatus = <p>Временных рядов нет.</p>;
    }
    const selected =
      series.data?.series.find((row) => row.participant_id === selectedId) ??
      series.data?.series[0];
    return (
      <div className="flex flex-col gap-6">
        {!timelineStatus && selected && series.data && (
          <label className="flex flex-col gap-2">
            Ряд участника
            <select
              className="rounded-md border bg-background p-2"
              value={selected.participant_id}
              onChange={(event) => setSelectedId(event.target.value)}
            >
              {series.data.series.map((row) => (
                <option key={row.participant_id} value={row.participant_id}>
                  {report.data.summary.participants.find(
                    (p) => p.participant_id === row.participant_id,
                  )?.display_name ?? 'Участник'}
                </option>
              ))}
            </select>
          </label>
        )}
        <MeetingReport
          report={report.data}
          series={
            selected && series.data
              ? { resolution: series.data.resolution, points: selected.points }
              : undefined
          }
          timelineStatus={timelineStatus}
        />
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-6" aria-label="Отчёт встречи">
      <ReportExport meetingId={meetingId} ended reportReady={report.data?.status === 'ready'} />
      {content()}
    </section>
  );
}
