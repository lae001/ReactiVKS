import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const mailbox = process.env.E2E_RESET_MAIL_DIR;

test('настоящее письмо: смена пароля, повтор токена и вход с новым паролем', async ({
  page,
  request,
}) => {
  test.skip(!mailbox, 'Нужен локальный почтовый ящик auth-service');
  const email = `reset-${randomUUID()}@example.invalid`;
  const oldPassword = 'LocalOld123';
  const newPassword = 'LocalNew123';
  const registered = await request.post('/api/v1/auth/register', {
    data: { email, password: oldPassword, display_name: 'Проверка восстановления' },
  });
  expect(registered.status()).toBe(201);

  await page.goto('/login');
  await page.getByRole('link', { name: 'Забыли пароль?' }).click();
  // На предыдущей странице есть одноимённое поле, ждём загрузки новой формы.
  await expect(page.getByRole('heading', { name: 'Восстановление пароля' })).toBeVisible();
  await page.getByLabel('Электронная почта').fill(email);
  await page.getByRole('button', { name: 'Отправить ссылку' }).click();
  await expect(page.getByRole('status')).toContainText('Если аккаунт');

  async function findLink() {
    for (const name of await readdir(mailbox!)) {
      if (!name.endsWith('.eml')) continue;
      const mail = await readFile(join(mailbox!, name), 'utf8');
      if (!mail.includes(`To: ${email}`)) continue;
      const [headers, body] = mail.split(/\r?\n\r?\n/, 2);
      if (!body) continue;
      const message = /content-transfer-encoding: base64/i.test(headers ?? '')
        ? Buffer.from(body, 'base64').toString('utf8')
        : body.replace(/=\r?\n/g, '').replace(/=3D/gi, '=');
      return message.match(/https?:\/\/[^\s]+\/reset-password\?token=[\w-]+/)?.[0];
    }
  }

  await expect.poll(findLink).toBeTruthy();
  const link = (await findLink())!;
  await page.goto(link);
  await page.getByLabel('Новый пароль').fill(newPassword);
  await page.getByRole('button', { name: 'Сохранить пароль' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto(link);
  await page.getByLabel('Новый пароль').fill(oldPassword);
  await page.getByRole('button', { name: 'Сохранить пароль' }).click();
  await expect(page.getByRole('alert')).toContainText('срок истёк');

  await page.getByRole('link', { name: 'Вернуться ко входу' }).click();
  await page.getByLabel('Электронная почта').fill(email);
  await page.getByLabel('Пароль').fill(oldPassword);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Неверная почта или пароль');
  await page.getByLabel('Пароль').fill(newPassword);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page).toHaveURL(/\/meetings$/);
});
