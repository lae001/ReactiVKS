import { defineConfig } from '@playwright/test';
import room from './playwright.room.config';

// Отдельные профили без виртуальных устройств. Сам тест дополнительно блокирует getUserMedia.
export default defineConfig({
  testDir: room.testDir,
  testMatch: 'room.room.ts',
  grep: /@no-capture/,
  workers: 1,
  timeout: room.timeout,
  webServer: room.webServer,
  use: { baseURL: room.use?.baseURL, permissions: [], trace: 'off' },
  projects: [
    {
      name: 'chrome',
      use: {
        browserName: 'chromium',
        channel: 'chrome',
        launchOptions: {
          args: ['--allow-loopback-in-peer-connection', '--deny-permission-prompts'],
        },
      },
    },
    {
      name: 'firefox',
      use: {
        browserName: 'firefox',
        ...(process.env.E2E_FIREFOX_PATH ? { channel: 'moz-firefox' } : {}),
        launchOptions: {
          executablePath: process.env.E2E_FIREFOX_PATH,
          firefoxUserPrefs: {
            'permissions.default.camera': 2,
            'permissions.default.microphone': 2,
            'media.navigator.permission.disabled': false,
            'media.peerconnection.ice.loopback': true,
          },
        },
      },
    },
  ],
});
