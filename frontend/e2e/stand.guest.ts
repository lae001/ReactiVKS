import { expect, test, type Page } from '@playwright/test';
import { denyMediaCapture } from './media-helpers';

// Только выделенная тестовая встреча. В приглашении не нужны параметры или токены.
function invitation() {
  const url = URL.parse(process.env.E2E_STAND_INVITE ?? '');
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/j\/[a-z2-7]{10}$/.test(url.pathname)
  ) {
    throw new Error('Для проверки нужна HTTPS-ссылка на отдельную тестовую встречу');
  }
  return url.href;
}

test('завершённая встреча не запрашивает устройства при открытии и обновлении', async ({
  page,
}) => {
  await denyMediaCapture(page);
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto(invitation());
  for (const width of [320, 1280]) {
    if (width === 1280) {
      await page.setViewportSize({ width, height: 800 });
      await page.reload();
    }
    await expect(page.getByRole('heading', { name: 'Встреча завершена' })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole('button', { name: 'Войти во встречу' })).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveAttribute('data-capture-requested', 'yes');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test('закрытые страницы отправляют гостя на страницу входа', async ({ page }) => {
  await denyMediaCapture(page);
  for (const path of ['/admin', '/meetings', '/settings']) {
    await page.goto(new URL(path, invitation()).href);
    await expect(page.getByRole('heading', { name: 'Вход', exact: true })).toBeVisible({
      timeout: 15000,
    });
    expect(new URL(page.url()).pathname).toBe('/login');
    await expect(page.locator('html')).not.toHaveAttribute('data-capture-requested', 'yes');
  }
});

async function join(page: Page, name: string) {
  await denyMediaCapture(page);
  await page.goto(invitation());
  const field = page.getByLabel('Как вас представить');
  await field.pressSequentially(name);
  await expect(field).toHaveValue(name);
  await page.getByRole('radio', { name: /Участвую без анализа/ }).check();
  await page.getByRole('button', { name: 'Войти во встречу' }).click();
}

test('ожидание организатора без захвата медиа @no-capture', async ({ page }, info) => {
  const name = 'QA ' + info.project.name;
  await join(page, name);
  await expect(page.getByText('Встреча еще не началась')).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Отменить ожидание' }).click();
  await expect(page.getByLabel('Как вас представить')).toHaveValue(name);
  await expect(page.getByRole('button', { name: 'Войти во встречу' })).toBeEnabled();
});

test('чат двух гостей и два обновления @no-capture', async ({ page, browser }, info) => {
  test.setTimeout(420000);
  const peer = await browser.newPage({ permissions: [] });
  const label = 'QA ' + info.project.name + ' ' + Date.now();
  async function openChat(tab: Page) {
    await expect(tab.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
      timeout: 90000,
    });
    await tab.getByRole('button', { name: /^Чат(,|$)/ }).click();
    await expect(tab.getByLabel('Сообщение', { exact: true })).toBeVisible();
  }
  try {
    await join(peer, 'QA Receiver');
    await openChat(peer);
    await join(page, 'QA Sender');
    await openChat(page);
    for (let i = 1; i <= 2; i++) {
      const text = label + '-' + i;
      const field = page.getByLabel('Сообщение', { exact: true });
      await field.pressSequentially(text);
      await expect(field).toHaveValue(text);
      await field.press('Enter');
      await expect(field).toHaveValue('');
      // Первый раз проверяем доставку, второй раз обновляем сразу после очистки поля.
      if (i === 1) {
        await expect(page.getByText(text, { exact: true }), 'Текст у отправителя').toBeVisible({
          timeout: 15000,
        });
        await expect(peer.getByText(text, { exact: true }), 'Доставка до обновления').toBeVisible({
          timeout: 15000,
        });
      }
      await page.reload();
      await openChat(page);
      await expect(page.locator('html')).not.toHaveAttribute('data-capture-requested', 'yes');
      for (const [role, tab] of [
        ['отправитель', page],
        ['получатель', peer],
      ] as const) {
        for (let j = 1; j <= i; j++) {
          const item = tab.getByText(label + '-' + j, { exact: true });
          await expect(item, `${role}, сообщение ${j} после обновления ${i}`).toHaveCount(1, {
            timeout: 15000,
          });
        }
      }
    }
  } finally {
    await peer.close();
  }
});
