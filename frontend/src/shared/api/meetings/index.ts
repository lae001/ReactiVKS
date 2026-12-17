import type { MeetingsApi } from './api';
import { createHttpMeetingsApi } from './http';
import { createMockMeetingsApi } from './mock';

export type { MeetingsApi } from './api';
export * from './types';

export type ApiMode = 'mock' | 'http';

/** Тестовые данные доступны только при разработке, даже если локальный .env попал в сборку. */
export function resolveApiMode(
  value: string | undefined,
  production = import.meta.env.PROD,
): ApiMode {
  return production || value === 'http' ? 'http' : 'mock';
}

export const API_MODE = resolveApiMode(import.meta.env.VITE_API_MODE);

const mock = createMockMeetingsApi();

/** Единственная точка доступа страниц к meeting-service. */
export const meetingsApi: MeetingsApi = API_MODE === 'http' ? createHttpMeetingsApi() : mock;

/** Сброс данных mock-режима (тесты). */
export function resetMockMeetings() {
  mock.reset();
}
