import '@testing-library/jest-dom/vitest';

import { resetMockMeetings } from '@/shared/api/meetings';
import { resetSession } from '@/shared/api/session';

import { server } from './server';

// В jsdom нет методов <dialog>. Модальность и возврат фокуса проверяем в Playwright.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
}

// Node-овский fetch не принимает относительные адреса, а приложение ходит на /api/... (один origin).
const nativeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) =>
  typeof input === 'string' && input.startsWith('/')
    ? nativeFetch(new URL(input, window.location.href), init)
    : nativeFetch(input, init);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  resetSession();
  resetMockMeetings();
  localStorage.clear();
  sessionStorage.clear();
});
afterAll(() => server.close());
