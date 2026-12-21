import type { Page, Request } from '@playwright/test';

// В установленном Firefox (BiDi) перехваченный запрос приходит без postData.
// Только в тестах с фиктивным API читаем тот же JSON на границе fetch.
export async function contractBody(page: Page) {
  if (
    page.context().browser()?.browserType().name() === 'firefox' &&
    process.env.E2E_FIREFOX_PATH
  ) {
    await page.addInitScript(() => {
      const bodies = new Map<string, string>();
      Object.assign(window, { fixtureBodies: bodies });
      const send = window.fetch;
      window.fetch = (input, init) => {
        if (
          typeof input === 'string' &&
          input.startsWith('/api/v1/') &&
          typeof init?.body === 'string'
        ) {
          bodies.set(input, init.body);
        }
        return send(input, init);
      };
    });
  }
  return async (request: Request) => {
    if (request.postData() !== null) return request.postDataJSON();
    const url = new URL(request.url());
    const body = await page.evaluate((path) => {
      const bodies = (window as Window & { fixtureBodies?: Map<string, string> }).fixtureBodies;
      const value = bodies?.get(path);
      bodies?.delete(path);
      return value;
    }, url.pathname + url.search);
    if (!body) throw new Error('В запросе к тестовому API отсутствует JSON');
    return JSON.parse(body);
  };
}
