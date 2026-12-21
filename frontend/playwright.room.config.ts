import { defineConfig } from '@playwright/test';
import { installedBrowserProjects } from './e2e/installed-browsers';

// Комната и вход через dev-api (режим VITE_API_MODE=http): виртуальные камера и микрофон,
// два контекста внутри теста (организатор и гость). Нужны livekit-server --dev и pnpm dev:api; Vite поднимает
// сам Playwright. auth-service не нужен: /api/v1/auth/* подменяется в тесте (page.route).
const mediaArgs = [
  '--allow-loopback-in-peer-connection',
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
];

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.room.ts',
  grepInvert: /@no-capture/,
  workers: 1,
  fullyParallel: false,
  reporter: 'list',
  timeout: 90_000,
  use: {
    baseURL: 'http://localhost:5173',
    launchOptions: {
      args: mediaArgs,
    },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    ...installedBrowserProjects(mediaArgs),
    ...(process.env.E2E_FIREFOX_PATH
      ? [
          {
            name: 'firefox',
            grep: /@receive-only|@media-reload/,
            use: {
              browserName: 'firefox' as const,
              channel: 'moz-firefox',
              launchOptions: {
                executablePath: process.env.E2E_FIREFOX_PATH,
                args: [],
                firefoxUserPrefs: {
                  'media.navigator.streams.fake': true,
                  'media.navigator.permission.fake': true,
                  'media.navigator.permission.disabled': true,
                  'media.peerconnection.ice.loopback': true,
                  'media.autoplay.default': 0,
                },
              },
            },
          },
        ]
      : []),
  ],
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:5173',
    reuseExistingServer: false,
    timeout: 60_000,
    env: { VITE_API_MODE: 'http' },
  },
});
