import { defineConfig, type Project } from '@playwright/test';
import { installedBrowserProjects } from './e2e/installed-browsers';

const localInvite = process.env.E2E_LOCAL_INVITE;
const mediaArgs = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
const webkit: Project = {
  name: 'webkit',
  use: {
    browserName: 'webkit',
    permissions: ['camera', 'microphone'],
    launchOptions: { args: [] },
  },
};

// Дополнительный настоящий стенд. 5183 и его процессы не управляются этим конфигом.
export default defineConfig({
  testDir: './e2e',
  testMatch: localInvite ? 'local-guest.integration.ts' : 'sprint6-services.integration.ts',
  workers: 1,
  timeout: 90_000,
  reporter: [['list'], ['json', { outputFile: '/tmp/reactivks-sprint6/integration-results.json' }]],
  outputDir: '/tmp/reactivks-sprint6/integration-output',
  use: {
    baseURL: 'http://localhost:5184',
    trace: 'off',
    launchOptions: { args: mediaArgs },
  },
  projects: [
    ...(localInvite ? installedBrowserProjects([...mediaArgs, '--mute-audio']) : []),
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
    ...(localInvite ? [webkit] : []),
    {
      name: 'firefox',
      use: {
        browserName: 'firefox',
        channel: process.env.E2E_FIREFOX_PATH ? 'moz-firefox' : undefined,
        launchOptions: {
          executablePath: process.env.E2E_FIREFOX_PATH,
          args: [],
          firefoxUserPrefs: {
            'media.navigator.streams.fake': true,
            // Учитывать виртуальный захват при проверке разрешений WebRTC, как и физический.
            'media.navigator.permission.fake': true,
            'media.navigator.permission.disabled': true,
            'media.peerconnection.ice.loopback': !localInvite,
            'media.autoplay.default': 0,
          },
        },
      },
    },
  ],
  webServer: localInvite
    ? undefined
    : {
        command: 'pnpm dev --port 5184 --strictPort',
        url: 'http://localhost:5184',
        reuseExistingServer: true,
        env: { VITE_API_MODE: 'http', VITE_DEV_MEETING_API_TARGET: 'http://127.0.0.1:8013' },
      },
});
