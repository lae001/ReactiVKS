import { expect, test, type Page } from '@playwright/test';

import { expectRemoteAudio, TRACK_PEER_CONNECTIONS } from './media-helpers';

// Действующая локальная встреча с одним тестовым организатором, без анализа эмоций.
function localInvite() {
  const invite = process.env.E2E_LOCAL_INVITE;
  if (!invite || !/^http:\/\/(localhost|127\.0\.0\.1):\d+\/j\/[a-z2-7]{10}$/.test(invite)) {
    throw new Error('Нужна ссылка на локальную тестовую встречу в E2E_LOCAL_INVITE');
  }
  return invite;
}

test('без WebRTC видны причина и действия вместо формы входа', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'RTCPeerConnection', { value: undefined });
  });
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto(localInvite());
  await expect(page.getByRole('alert')).toContainText('WebRTC');
  await expect(page.getByRole('button', { name: 'Копировать ссылку' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Войти во встречу' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

async function joinGuest(page: Page) {
  await page.addInitScript(TRACK_PEER_CONNECTIONS);
  await page.goto(localInvite());
  const name = page.getByLabel('Как вас представить');
  await expect(page.getByRole('meter', { name: 'Уровень микрофона' })).toBeVisible();
  await name.pressSequentially('Media Test');
  await expect(name).toHaveValue('Media Test');
  await page.getByRole('button', { name: 'Войти во встречу' }).click();
  await expect(page).toHaveURL(/\/room\//);
  await expect(page.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
    timeout: 20_000,
  });
}

async function expectRemoteMedia(page: Page) {
  const video = page.locator('[data-lk-local-participant="false"] video').first();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 15_000 })
    .toBeGreaterThan(0);
  await expectRemoteAudio(page, 'организатор');
}

test('после серии быстрых обновлений гость остаётся в той же ВК со звуком и видео', async ({
  page,
}) => {
  await joinGuest(page);
  const self = page.locator('[data-lk-local-participant="true"][data-participant-identity]');
  const identity = await self.getAttribute('data-participant-identity');
  expect(identity).toBeTruthy();
  await expectRemoteMedia(page);

  // Первые четыре входа прерываем сразу после появления комнаты, не ожидая готовности WebRTC.
  for (let i = 0; i < 5; i++) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('lk-state').waitFor({ state: 'attached', timeout: 10_000 });
  }
  await expect(page.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
    timeout: 25_000,
  });
  await expect(self).toHaveAttribute('data-participant-identity', identity!);
  await expectRemoteMedia(page);
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Вы вышли из встречи' })).toBeVisible();
});

test('после обновления нет запроса выключенного микрофона и повторных запросов включённого', async ({
  page,
}) => {
  await joinGuest(page);
  const mic = page.getByRole('button', { name: 'Микрофон', exact: true });
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await mic.click();
  await expect(mic).toHaveAttribute('aria-pressed', 'false');

  // Считаем вызовы API в новом документе, не подменяя разрешения браузера.
  await page.addInitScript(() => {
    const open = MediaDevices.prototype.getUserMedia;
    const counters = Object.assign(window, { micRequests: 0 });
    MediaDevices.prototype.getUserMedia = function (constraints) {
      if (constraints?.audio) counters.micRequests++;
      return open.call(this, constraints);
    };
  });
  await page.reload();
  await expect(page.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
    timeout: 25_000,
  });
  await expectRemoteMedia(page);
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
  const requests = () =>
    page.evaluate(() => (window as Window & { micRequests?: number }).micRequests);
  expect(await requests()).toBe(0);
  await mic.click();
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  expect(await requests()).toBe(1);
  await page.reload();
  await expect(page.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
    timeout: 25_000,
  });
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await expectRemoteMedia(page);
  expect(await requests()).toBe(1);
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
});

test('гость подключается к локальной встрече, принимает видео и звук и передаёт видео', async ({
  page,
}) => {
  await joinGuest(page);
  await expectRemoteMedia(page);
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const pcs = (window as unknown as { __pcs: RTCPeerConnection[] }).__pcs;
          let frames = 0;
          for (const pc of pcs) {
            (await pc.getStats()).forEach((stat) => {
              if (stat.type === 'outbound-rtp' && stat.kind === 'video')
                frames += stat.framesSent ?? 0;
            });
          }
          return frames;
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Вы вышли из встречи' })).toBeVisible();
});

test('обновление вкладки без камеры сохраняет участника и восстанавливает звук и видео', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const open = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = async function (constraints) {
      if (constraints?.video) throw new DOMException('Нет камеры', 'NotFoundError');
      return open.call(this, constraints);
    };
  });
  await joinGuest(page);
  const self = page.locator('[data-lk-local-participant="true"][data-participant-identity]');
  await expect(page.getByRole('button', { name: 'Камера', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  const identity = await self.getAttribute('data-participant-identity');
  expect(identity).toBeTruthy();
  await expectRemoteMedia(page);
  await page.reload();
  await expect(page.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
    timeout: 20_000,
  });
  await expect(self).toHaveAttribute('data-participant-identity', identity!);
  await expect(page.getByRole('button', { name: 'Камера', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(page.getByRole('button', { name: 'Микрофон', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expectRemoteMedia(page);
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
});
