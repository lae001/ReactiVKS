import { defineConfig } from '@playwright/test';

// Запускаем те же сценарии на готовом dist. Ответы API подменяет браузер.
// Если приложение выберет данные из памяти, запросов к серверу не будет и тесты упадут.
const origin = 'http://127.0.0.1:5291';
export default defineConfig({
  testDir: './e2e',
  testMatch: ['sprint6.contract.ts', 'password-reset.contract.ts'],
  workers: 1,
  reporter: 'list',
  use: { baseURL: origin, viewport: { width: 1440, height: 900 } },
  webServer: {
    command: 'pnpm exec vite preview --host 127.0.0.1 --port 5291 --strictPort',
    url: origin,
    reuseExistingServer: false,
  },
});
