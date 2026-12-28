import { expect, test, type Page } from '@playwright/test';
import { denyMediaCapture } from './media-helpers';

const screens = [
  ['/login', 'Войти', false],
  ['/register', 'Создать аккаунт', false],
  ['/meetings', 'Ближайшие', true],
  ['/meetings/new', 'Новая встреча', true],
  ['/meetings/m-later', 'Интервью', true],
  ['/meetings/m-ended', 'Участники', true],
  ['/settings', 'Сохранить имя', true],
  ['/j/demoactive', 'Войти во встречу', false],
  ['/room/m-active', 'Идет анализ эмоций', true],
] as const;

async function prepare(page: Page, signedIn: boolean) {
  await denyMediaCapture(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const user = {
    id: '0192a000-0000-7000-8000-000000000001',
    email: 'qa@example.org',
    display_name: 'Тест интерфейса',
    role: 'organizer',
  };
  await page.route('**/api/v1/auth/config', (r) =>
    r.fulfill({ json: { registration_enabled: true, password_reset_enabled: false } }),
  );
  await page.route('**/api/v1/auth/refresh', (r) =>
    signedIn
      ? r.fulfill({ json: { access_token: 'mock', token_type: 'Bearer', expires_in: 900, user } })
      : r.fulfill({ status: 401, json: { code: 'unauthorized', status: 401 } }),
  );
  await page.route('**/api/v1/users/me', (r) => r.fulfill({ json: user }));
}

for (const width of [360, 1280]) {
  for (const [path, ready, signedIn] of screens) {
    test(`${path}, ${width} px: ширина, шрифт и уменьшение движения`, async ({ page }) => {
      await prepare(page, signedIn);
      await page.setViewportSize({ width, height: width === 360 ? 740 : 800 });
      await page.goto(path);
      await expect(page.getByText(ready, { exact: false }).first()).toBeVisible({ timeout: 8000 });
      if (path === '/meetings/m-ended')
        await expect(page.locator('.recharts-surface').first()).toBeVisible();
      const layout = await page.evaluate(async () => {
        await document.fonts.ready;
        return {
          width: document.documentElement.scrollWidth,
          font: [...document.fonts].some(
            (font) => font.family.includes('Onest') && font.status === 'loaded',
          ),
          longTransitions: [...document.querySelectorAll('button, input, a')].filter((el) =>
            getComputedStyle(el)
              .transitionDuration.split(',')
              .some((t) => parseFloat(t) > 0.001),
          ).length,
        };
      });
      expect(layout).toEqual({ width, font: true, longTransitions: 0 });
      if (path === '/room/m-active') {
        const invite = page.getByRole('button', { name: 'Пригласить', exact: true });
        await expect(invite).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      }
      if (path === '/room/m-active' || path === '/login') {
        const control =
          path === '/login'
            ? page.getByLabel('Электронная почта')
            : page.getByRole('button', { name: 'Чат', exact: true });
        await page.keyboard.press('Tab');
        await control.focus();
        await expect(control).toBeFocused();
        await expect(control).toHaveCSS('outline-style', 'solid');
        await expect(control).toHaveCSS('outline-width', '2px');
        await expect(control).toHaveCSS(
          'outline-color',
          path === '/login' ? 'rgb(11, 85, 99)' : 'rgb(232, 238, 241)',
        );
      }
    });
  }
}
