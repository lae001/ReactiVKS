import { contractBody } from './contract-body';
import { expect, test, type Page } from '@playwright/test';

async function authConfig(page: Page, enabled: boolean) {
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({ status: 401, json: { code: 'invalid_token' } }),
  );
  await page.route('**/api/v1/auth/config', (route) =>
    route.fulfill({ json: { registration_enabled: true, password_reset_enabled: enabled } }),
  );
}

test('запрос письма и смена пароля по ссылке на узком экране', async ({ page }) => {
  const readBody = await contractBody(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await authConfig(page, true);
  await page.route('**/api/v1/auth/password-reset/request', async (route) => {
    expect(await readBody(route.request())).toEqual({ email: 'demo@example.invalid' });
    await route.fulfill({ status: 202 });
  });
  await page.route('**/api/v1/auth/password-reset/confirm', async (route) => {
    expect(await readBody(route.request())).toEqual({
      token: 'fixture-token',
      new_password: 'Demo123456',
    });
    await route.fulfill({ status: 204 });
  });

  await page.goto('/login');
  await page.getByRole('link', { name: 'Забыли пароль?' }).click();
  // На предыдущей странице есть одноимённое поле, ждём загрузки новой формы.
  await expect(page.getByRole('heading', { name: 'Восстановление пароля' })).toBeVisible();
  await page.getByLabel('Электронная почта').fill('demo@example.invalid');
  await page.getByRole('button', { name: 'Отправить ссылку' }).click();
  await expect(page.getByRole('status')).toContainText('Если аккаунт');
  expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(360);

  await page.goto('/reset-password?token=fixture-token');
  await page.getByLabel('Новый пароль').fill('abc');
  await page.getByRole('button', { name: 'Сохранить пароль' }).click();
  await expect(page.getByText('Минимум 8 символов')).toBeVisible();
  await page.getByLabel('Новый пароль').fill('Demo123456');
  await page.getByRole('button', { name: 'Сохранить пароль' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('status')).toContainText('Пароль изменён');
});

test('просроченная ссылка позволяет запросить новое письмо', async ({ page }) => {
  await authConfig(page, true);
  await page.route('**/api/v1/auth/password-reset/confirm', (route) =>
    route.fulfill({ status: 400, json: { code: 'invalid_reset_token' } }),
  );
  await page.goto('/reset-password?token=expired');
  await page.getByLabel('Новый пароль').fill('Demo123456');
  await page.getByRole('button', { name: 'Сохранить пароль' }).click();
  await expect(page.getByRole('alert')).toContainText('срок истёк');
  await page.getByRole('link', { name: 'Запросить новую ссылку' }).click();
  await expect(page).toHaveURL(/\/reset-password$/);
  await expect(page.getByLabel('Электронная почта')).toBeVisible();
});

test('выключенное восстановление скрыто на входе и по прямой ссылке', async ({ page }) => {
  await authConfig(page, false);
  await page.goto('/login');
  await expect(page.getByRole('link', { name: 'Зарегистрироваться' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Забыли пароль?' })).toHaveCount(0);
  await page.goto('/reset-password?token=fixture-token');
  await expect(page.getByRole('alert')).toContainText('сейчас недоступно');
  await expect(page.getByRole('button', { name: 'Сохранить пароль' })).toHaveCount(0);
});

test('прямая ссылка ждёт настройки сервиса и сохраняется при повторе после ошибки', async ({
  page,
}) => {
  await authConfig(page, true);
  let deliver!: () => void;
  const waiting = new Promise<void>((resolve) => {
    deliver = resolve;
  });
  await page.route(
    '**/api/v1/auth/config',
    async (route) => {
      await waiting;
      await route.fulfill({ status: 503, json: { code: 'unavailable' } });
    },
    { times: 1 },
  );
  await page.goto('/reset-password?token=fixture-token');
  try {
    await expect(page.getByRole('status')).toContainText('Проверяем доступность');
    await expect(page.getByLabel('Новый пароль')).toHaveCount(0);
  } finally {
    deliver();
  }
  await expect(page.getByRole('alert')).toContainText('Не удалось проверить');
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByLabel('Новый пароль')).toBeVisible();
  await expect(page).toHaveURL(/token=fixture-token$/);
});
