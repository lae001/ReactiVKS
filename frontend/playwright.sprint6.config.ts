import { defineConfig } from '@playwright/test';
import { installedBrowserProjects } from './e2e/installed-browsers';

// Контрактные HTTP-сценарии без изменения пользовательского стенда :5183.
// Браузер можно выбрать через --project: chromium, chrome, firefox или webkit.
export default defineConfig({
  testDir: './e2e',
  testMatch: ['sprint6.contract.ts', 'password-reset.contract.ts'],
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  reporter: [['list']],
  outputDir: '/tmp/reactivks-sprint6/playwright',
  use: { baseURL: 'http://127.0.0.1:5184', trace: 'off', viewport: { width: 1440, height: 900 } },
  projects: [
    ...installedBrowserProjects(),
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
    {
      name: 'firefox',
      use: {
        browserName: 'firefox',
        channel: process.env.E2E_FIREFOX_PATH ? 'moz-firefox' : undefined,
        launchOptions: { executablePath: process.env.E2E_FIREFOX_PATH },
      },
    },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: 'pnpm dev --host 127.0.0.1 --port 5184 --strictPort',
    url: 'http://127.0.0.1:5184',
    reuseExistingServer: true,
    env: { VITE_API_MODE: 'http', VITE_DEV_MEETING_API_TARGET: 'http://127.0.0.1:8013' },
  },
});
