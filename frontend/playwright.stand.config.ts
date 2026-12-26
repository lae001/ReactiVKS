import { defineConfig } from '@playwright/test';
import local from './playwright.no-capture.config';

const phase = process.env.E2E_STAND_PHASE ?? 'waiting';
const scenarios = new Map([
  ['waiting', /ожидание организатора/],
  ['chat', /чат двух гостей/],
  ['ended', /завершённая встреча|закрытые страницы/],
]);
const grep = scenarios.get(phase);
if (!grep) throw new Error('E2E_STAND_PHASE должен быть waiting, chat или ended');

export default defineConfig({
  testDir: './e2e',
  testMatch: 'stand.guest.ts',
  grep,
  workers: 1,
  projects: local.projects,
  use: { permissions: [], trace: 'off', screenshot: 'off', video: 'off' },
  timeout: 60000,
  reporter: 'list',
});
