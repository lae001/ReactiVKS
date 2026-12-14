import type { Project } from '@playwright/test';

/** Дополнительные сборки Chromium для приёмки. Каждая использует временный профиль Playwright. */
export function installedBrowserProjects(args: string[] = []): Project[] {
  return [
    { name: 'edge', executablePath: process.env.E2E_EDGE_PATH },
    { name: 'yandex', executablePath: process.env.E2E_YANDEX_PATH },
  ].flatMap(({ name, executablePath }) =>
    executablePath
      ? [
          {
            name,
            use: { browserName: 'chromium' as const, launchOptions: { executablePath, args } },
          },
        ]
      : [],
  );
}
