import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectConnected } from './local-meeting';
import { checkLimitedChannel, prepareChannel } from './limited-channel';

import {
  denyMediaCapture,
  expectRemoteAudio,
  expectRemoteVideo,
  selectedIcePairs,
  TRACK_PEER_CONNECTIONS,
} from './media-helpers';

// Организатор и гость в двух контекстах одного Chromium: SPA в режиме VITE_API_MODE=http ходит через
// прокси Vite в dev-api (127.0.0.1:8002), токены LiveKit выдает dev-api (livekit-server --dev).
// Запуск: livekit-server --dev --bind 127.0.0.1 --node-ip 127.0.0.1, pnpm dev:api, pnpm test:e2e:room.

const organizer = {
  id: '0192a000-0000-7000-8000-000000000001',
  email: 'ivan@example.ru',
  display_name: 'Иван Петров',
  role: 'organizer',
};

/**
 * Access-токен как у auth-service: JWT с claims `sub`, `role`, `name` (docs/architecture/05-security-privacy.md).
 * dev-api подпись не проверяет, но берет из `name` имя организатора для токена LiveKit.
 */
const ACCESS_TOKEN = [
  { alg: 'none' },
  { sub: organizer.id, role: organizer.role, name: organizer.display_name },
]
  .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
  .concat('e2e')
  .join('.');

/** auth-service не нужен: вход организатора подменяется, у гостя сессии нет. */
async function mockAuth(page: Page, signedIn: boolean) {
  await page.route('**/api/v1/auth/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/auth/config')) {
      return route.fulfill({
        json: { registration_enabled: false, password_reset_enabled: false },
      });
    }
    if (url.endsWith('/auth/refresh') && signedIn) {
      return route.fulfill({
        json: {
          access_token: ACCESS_TOKEN,
          token_type: 'Bearer',
          expires_in: 900,
          user: organizer,
        },
      });
    }
    return route.fulfill({
      status: 401,
      contentType: 'application/problem+json',
      json: { code: 'unauthorized', title: 'unauthorized', status: 401 },
    });
  });
}

async function newPage(context: BrowserContext, signedIn: boolean) {
  const page = await context.newPage();
  await page.addInitScript(TRACK_PEER_CONNECTIONS, process.env.E2E_ICE_RELAY === '1');
  await mockAuth(page, signedIn);
  return page;
}

test('режим http: организатор создает и начинает встречу, гость входит по /j/<код>', async ({
  browser,
}) => {
  const options = { permissions: ['camera', 'microphone'], locale: 'ru-RU' };
  const orgContext = await browser.newContext(options);
  const guestContext = await browser.newContext({
    ...options,
    viewport: { width: 360, height: 800 },
  });
  const org = await newPage(orgContext, true);
  const guest = await newPage(guestContext, false);
  const pages = [org, guest];
  const channelSessions =
    process.env.E2E_LIMIT_CHANNEL === '1' ? await Promise.all(pages.map(prepareChannel)) : [];
  await org.routeWebSocket('**/ws', (socket) => socket.close({ code: 1013 }));

  // запросы meeting-service, которые дошли до dev-api через прокси Vite (auth-service не запущен)
  const served: string[] = [];
  org.on('response', (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/api/v1/') && !url.pathname.startsWith('/api/v1/auth')) {
      if (r.status() < 400 && r.headers()['x-request-id']) served.push(url.pathname);
    }
  });

  // 1. вход организатора (сессия подменена) и список встреч из dev-api
  await org.goto('/meetings');
  await expect(org.getByRole('heading', { level: 1, name: 'Встречи' })).toBeVisible();
  await expect(org.getByRole('region', { name: 'Ближайшие' })).toBeVisible();
  await expect.poll(() => served).toContain('/api/v1/meetings');

  // 2. создание встречи: настройки по умолчанию из GET /settings (dev-api)
  await org.goto('/meetings/new');
  await org.getByLabel('Название').fill('E2E: встреча через dev-api');
  await org.getByRole('button', { name: 'Создать и получить ссылку' }).click();
  await expect(org.getByText('Встреча создана')).toBeVisible();
  const inviteUrl = (await org.locator('p.break-all').innerText()).trim();
  const code = /\/j\/([a-z2-7]{10})$/.exec(inviteUrl)?.[1];
  expect(code, `ссылка-приглашение: ${inviteUrl}`).toBeTruthy();
  await expect.poll(() => served).toContain('/api/v1/settings');

  // 3. пока организатор не вошел, гость видит лобби, но войти не может (meeting_not_started)
  await guest.goto(`/j/${code}`);
  await expect(
    guest.getByRole('heading', { level: 1, name: 'E2E: встреча через dev-api' }),
  ).toBeVisible();
  await guest.getByLabel('Как вас представить').fill('Анна Гостева');
  await guest.getByRole('radio', { name: /Разрешаю анализ/ }).check();
  await guest.getByRole('button', { name: 'Войти во встречу' }).click();
  await expect(guest.getByText('Встреча еще не началась')).toBeVisible();

  // 4. организатор начинает встречу: POST /meetings/{id}/join (dev-api создает комнату LiveKit)
  await org.getByRole('link', { name: 'Открыть карточку' }).click();
  await org.getByRole('button', { name: 'Начать встречу' }).click();
  await expect(org).toHaveURL(/\/room\/[0-9a-f-]{36}$/);
  const meetingId = /\/room\/([0-9a-f-]{36})$/.exec(org.url())?.[1];
  const card = await org.request.get(`/api/v1/meetings/${meetingId}`, {
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
  });
  expect(card.status()).toBe(200);
  expect(await card.json()).toMatchObject({ status: 'active' });

  // 5. гость, который ждал, входит сам (опрос раз в 5 с) и получает participant_token
  await expect(guest).toHaveURL(new RegExp(`/room/${meetingId}$`), { timeout: 20_000 });
  const token = await guest.evaluate(() => sessionStorage.getItem('vks_participant_token'));
  expect(token).toMatch(/^pt_/);

  // 6. организатор видит гостя в REST-списке участников (из dev-api)
  const participants = await org.request.get(`/api/v1/meetings/${meetingId}/participants`, {
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
  });
  const items = ((await participants.json()) as { items: { display_name: string; role: string }[] })
    .items;
  expect(items.map((p) => p.display_name)).toEqual(
    expect.arrayContaining(['Иван Петров', 'Анна Гостева']),
  );

  // 7. оба в комнате LiveKit по токенам dev-api: соединение установлено, две плитки у каждого
  for (const page of [org, guest]) {
    await expect(page.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('lk-gallery')).toHaveAttribute('data-tiles', '2');
  }

  // 8. видят и слышат друг друга (кадры идут, входящие байты аудио растут)
  await expectRemoteVideo(org, 'Анна Гостева');
  await expectRemoteVideo(guest, 'Иван Петров');
  await expectRemoteAudio(org, 'Анна Гостева');
  await expectRemoteAudio(guest, 'Иван Петров');
  expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await guest.getByRole('button', { name: 'Ещё' }).click();
  await guest.getByRole('menuitem', { name: 'Устройства' }).click();
  await expect(guest.getByRole('group', { name: 'Выбор устройств' })).toBeVisible();
  await guest.keyboard.press('Escape');
  await guest.setViewportSize({ width: 1280, height: 800 });

  if (process.env.E2E_ICE_RELAY === '1') {
    for (const page of [org, guest]) {
      const pairs = await selectedIcePairs(page);
      expect(pairs.length).toBeGreaterThan(0);
      for (const pair of pairs) {
        expect(pair.local).toBe('relay');
        expect(pair.state).toBe('succeeded');
      }
    }
  }

  if (channelSessions.length) {
    test.setTimeout(300_000);
    await checkLimitedChannel(pages, channelSessions, test.info());
  }

  // 9. состав и роли берутся из LiveKit (имя в токене, атрибуты vks.*), панель управления по-русски
  const controls = guest.getByRole('contentinfo', { name: 'Управление встречей' });
  for (const label of ['Микрофон', 'Камера', 'Устройства', 'Участники', 'Выйти']) {
    await expect(controls.getByRole('button', { name: label })).toBeVisible();
  }
  await guest.getByRole('button', { name: 'Участники' }).click();
  const panel = guest.getByRole('tabpanel');
  await expect(panel).toContainText('Анна Гостева');
  await expect(panel).toContainText('Иван Петров');
  await expect(panel).toContainText('Организатор');
  await expect(guest.getByRole('tab', { name: /Участники · 2/ })).toBeVisible();

  // 10. чат на LiveKit (lk.chat): сообщения доходят в обе стороны
  await guest.getByRole('button', { name: 'Чат' }).click();
  await org.getByRole('button', { name: 'Чат' }).click();
  await guest.getByLabel('Сообщение').fill('Привет от гостя');
  await guest.getByRole('button', { name: 'Отправить' }).click();
  await expect(org.getByRole('list').getByText('Привет от гостя')).toBeVisible();
  await org.getByLabel('Сообщение').fill('Ответ организатора');
  await org.getByRole('button', { name: 'Отправить' }).click();
  await expect(guest.getByRole('list').getByText('Ответ организатора')).toBeVisible();
  await expect(guest.getByRole('list').getByText(/^Вы ·/)).toBeVisible();

  // 11. согласие: PUT /participants/me/consent обновляет атрибут vks.consent в LiveKit, организатор видит
  await org.getByRole('tab', { name: /Участники/ }).click();
  const guestRow = org.getByRole('listitem').filter({ hasText: 'Анна Гостева' });
  const consentToggle = (page: Page) => page.getByRole('button', { name: 'Анализ моих эмоций' });
  await expect(guestRow).toContainText('Анализ разрешен');
  await consentToggle(guest).click();
  await expect(consentToggle(guest)).toHaveAttribute('aria-pressed', 'false');
  await expect(guestRow).toContainText('Анализ отключен');
  await consentToggle(guest).click();
  await expect(guestRow).toContainText('Анализ разрешен');
  // у организатора то же через Bearer и ?meeting_id=
  await consentToggle(org).click();
  await expect(consentToggle(org)).toHaveAttribute('aria-pressed', 'true');
  // Отказ потока эмоций в HTTP-режиме не разрывает соединение с LiveKit.
  await org.getByRole('button', { name: 'Эмоции' }).click();
  await expect(org.getByRole('tabpanel', { name: 'Эмоции' })).toContainText(
    'Поток эмоций недоступен. Видеосвязь продолжается.',
  );
  await expectRemoteVideo(org, 'Анна Гостева');
  await expectRemoteAudio(org, 'Анна Гостева');

  // 12. модерация: выключить микрофон и камеру гостя (REST → LiveKit), каждое с подтверждением
  await org.getByRole('tab', { name: /Участники/ }).click();
  const confirmIn = (page: Page, label: string) =>
    page.getByRole('alertdialog').getByRole('button', { name: label });
  await org.getByRole('button', { name: 'Выключить микрофон: Анна Гостева' }).click();
  await expect(guest.getByRole('button', { name: 'Микрофон' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await confirmIn(org, 'Выключить микрофон').click();
  await expect(guest.getByRole('button', { name: 'Микрофон' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await org.getByRole('button', { name: 'Выключить камеру: Анна Гостева' }).click();
  await confirmIn(org, 'Выключить камеру').click();
  await expect(guest.getByRole('button', { name: 'Камера' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );

  // 13. удаление: гость видит «Вас удалили из встречи», перезагрузкой вернуться нельзя
  await org.getByRole('button', { name: 'Удалить из встречи: Анна Гостева' }).click();
  await confirmIn(org, 'Удалить из встречи').click();
  await expect(guest.getByRole('heading', { name: 'Вас удалили из встречи' })).toBeVisible();
  await expect(org.getByTestId('lk-gallery')).toHaveAttribute('data-tiles', '1', {
    timeout: 20_000,
  });
  await guest.reload();
  await expect(guest.getByRole('heading', { name: 'Вас удалили из встречи' })).toBeVisible();

  // 14. По приглашению удалённый гость со старой сессией получает отказ.
  await guest.goto(`/j/${code}`);
  const previousName = guest.getByLabel('Как вас представить');
  await expect(previousName).toHaveValue('Анна Гостева');
  await expect(previousName).not.toBeEditable();
  await guest.getByRole('radio', { name: /Разрешаю анализ/ }).check();
  await guest.getByRole('button', { name: 'Войти во встречу' }).click();
  await expect(guest.getByRole('heading', { name: 'Вас удалили из встречи' })).toBeVisible();

  // Организатор продолжает встречу с другим приглашённым участником.
  const secondGuestContext = await browser.newContext(options);
  const secondGuest = await newPage(secondGuestContext, false);
  await secondGuest.goto(`/j/${code}`);
  await secondGuest.getByLabel('Как вас представить').fill('Новый участник');
  await secondGuest.getByRole('radio', { name: /Разрешаю анализ/ }).check();
  await secondGuest.getByRole('button', { name: 'Войти во встречу' }).click();
  await expect(secondGuest.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
    timeout: 20_000,
  });
  await expect(org.getByTestId('lk-gallery')).toHaveAttribute('data-tiles', '2', {
    timeout: 20_000,
  });

  // 15. завершение встречи организатором: подтверждение, карточка у него, экран у гостя
  await org.getByRole('button', { name: 'Завершить встречу' }).click();
  await confirmIn(org, 'Завершить встречу').click();
  await expect(org).toHaveURL(new RegExp(`/meetings/${meetingId}$`));
  await expect(secondGuest.getByRole('heading', { name: 'Встреча завершена' })).toBeVisible({
    timeout: 20_000,
  });
  const ended = await org.request.get(`/api/v1/meetings/${meetingId}`, {
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
  });
  expect(await ended.json()).toMatchObject({ status: 'ended' });

  await orgContext.close();
  await guestContext.close();
  await secondGuestContext.close();
});

for (const denied of [false, true]) {
  test(
    `гость ${denied ? 'без доступа к устройствам' : 'с камерой и микрофоном'} получает видео и звук после двух обновлений`,
    { tag: denied ? '@receive-only' : '@media-reload' },
    async ({ browser, page }) => {
      await page.addInitScript(TRACK_PEER_CONNECTIONS);
      await mockAuth(page, true);
      await page.goto('/meetings/new');
      await page.getByLabel('Название').pressSequentially('Media test');
      await page.getByRole('checkbox', { name: /Анализировать эмоции/ }).uncheck();
      await page.getByRole('button', { name: 'Создать и получить ссылку' }).click();
      const invite = new URL((await page.locator('p.break-all').innerText()).trim());
      await page.getByRole('link', { name: 'Открыть карточку' }).click();
      await page.getByRole('button', { name: 'Начать встречу' }).click();
      await expectConnected(page);

      const context = await browser.newContext();
      try {
        const guest = await newPage(context, false);
        if (denied) await denyMediaCapture(guest);
        await guest.goto(invite.pathname);
        if (denied) {
          await expect(guest.getByRole('alert')).toContainText('не дал доступ к микрофону');
          await expect(guest.getByRole('alert')).toContainText('не дал доступ к камере');
        }
        await guest.getByLabel('Как вас представить').pressSequentially('Guest');
        await guest.getByRole('button', { name: 'Войти во встречу' }).click();
        await guest.addInitScript(() => {
          function checkBackground() {
            if (document.body && document.readyState !== 'loading') {
              for (const layer of [document.documentElement, document.body]) {
                if (getComputedStyle(layer).backgroundColor !== 'rgb(18, 26, 32)') {
                  document.documentElement.dataset.lightFrame = 'yes';
                }
              }
            }
            if (!document.querySelector('[data-testid="lk-state"][data-state="connected"]'))
              requestAnimationFrame(checkBackground);
          }
          requestAnimationFrame(checkBackground);
        });
        for (let i = 0; i < 3; i++) {
          if (i > 0) await guest.reload();
          // При таймауте сохраняем только состояния WebRTC, без SDP, адресов и токенов.
          try {
            await expectConnected(guest);
          } catch (error) {
            const states = await guest.evaluate(() =>
              (window as unknown as { __pcs: RTCPeerConnection[] }).__pcs.map((pc) => ({
                ice: pc.iceConnectionState,
                gathering: pc.iceGatheringState,
                connection: pc.connectionState,
              })),
            );
            await test.info().attach('webrtc.json', {
              body: JSON.stringify(states),
              contentType: 'application/json',
            });
            if (await guest.getByText(/WEBRTC_TIMEOUT/).isVisible()) {
              await expect(guest.getByRole('link', { name: 'К приглашению' })).toHaveAttribute(
                'href',
                invite.pathname,
              );
              await expect(
                guest.getByRole('button', { name: 'Копировать приглашение' }),
              ).toBeVisible();
            }
            throw error;
          }
          await expectRemoteVideo(guest, organizer.display_name);
          await expectRemoteAudio(guest, organizer.display_name);
          if (!denied) {
            await expectRemoteVideo(page, 'Guest');
            await expectRemoteAudio(page, 'Guest');
          }
          if (i > 0) {
            await expect(guest.locator('html')).not.toHaveAttribute('data-light-frame', 'yes');
            if (denied)
              await expect(guest.locator('html')).not.toHaveAttribute(
                'data-capture-requested',
                'yes',
              );
          }
        }
      } finally {
        await context.close();
      }
    },
  );
}

async function planWithoutCapture(page: Page, analysis: boolean) {
  await denyMediaCapture(page);
  await page.addInitScript(TRACK_PEER_CONNECTIONS, process.env.E2E_ICE_RELAY === '1');
  await mockAuth(page, true);
  await page.goto('/meetings/new');
  await page.getByLabel('Название').pressSequentially('Chat test');
  await page.getByRole('checkbox', { name: /Анализировать эмоции/ }).setChecked(analysis);
  await page.getByRole('button', { name: 'Создать и получить ссылку' }).click();
  return new URL((await page.locator('p.break-all').innerText()).trim()).pathname;
}

test(
  'вход, чат и два обновления без устройств у обеих сторон',
  { tag: '@no-capture' },
  async ({ page, browser }) => {
    const invitePath = await planWithoutCapture(page, false);
    await page.getByRole('link', { name: 'Открыть карточку' }).click();
    await page.getByRole('button', { name: 'Начать встречу' }).click();
    await expectConnected(page);

    const context = await browser.newContext({ permissions: [] });
    try {
      const guest = await newPage(context, false);
      await denyMediaCapture(guest);
      await guest.goto(invitePath);
      await expect(guest.getByRole('alert')).toContainText('не дал доступ к микрофону');
      const name = guest.getByLabel('Как вас представить');
      await name.pressSequentially('Guest');
      await expect(name).toHaveValue('Guest');
      await guest.getByRole('button', { name: 'Войти во встречу' }).click();
      await page.getByRole('button', { name: 'Чат' }).click();
      for (let i = 0; i < 3; i++) {
        if (i) await guest.reload();
        await expectConnected(guest);
        if (i)
          await expect(guest.locator('html')).not.toHaveAttribute('data-capture-requested', 'yes');
        await guest.getByRole('button', { name: 'Чат' }).click();
        if (i > 0) {
          const previous = 'Test ' + (i - 1);
          await expect(guest.getByText(previous, { exact: true })).toHaveCount(1, {
            timeout: 15000,
          });
          await expect(page.getByText(previous, { exact: true })).toHaveCount(1, {
            timeout: 10000,
          });
        }
        const message = 'Test ' + i;
        await guest.getByLabel('Сообщение').pressSequentially(message);
        await guest.getByRole('button', { name: 'Отправить' }).click();
        // Второй раз обновляем сразу после подтверждения отправки, не ожидая получателя.
        await expect(guest.getByLabel('Сообщение')).toHaveValue('');
        if (i !== 1) {
          await expect(page.getByText(message, { exact: true })).toBeVisible({ timeout: 10000 });
        }
      }
    } finally {
      await context.close();
    }
  },
);

test(
  'гость без устройств вводит имя, отказывается от анализа и отменяет ожидание',
  { tag: '@no-capture' },
  async ({ page, browser }) => {
    const invitePath = await planWithoutCapture(page, true);
    const context = await browser.newContext({ permissions: [] });
    try {
      const guest = await newPage(context, false);
      await denyMediaCapture(guest);
      await guest.goto(invitePath);
      await expect(guest.getByRole('alert')).toContainText('не дал доступ к камере');
      const name = guest.getByLabel('Как вас представить');
      await name.pressSequentially('Guest');
      await guest.getByRole('radio', { name: /Участвую без анализа/ }).check();
      await expect(name).toHaveValue('Guest');
      const enter = guest.getByRole('button', { name: 'Войти во встречу' });
      await enter.click();
      await expect(guest.getByText('Встреча еще не началась')).toBeVisible();
      await guest.getByRole('button', { name: 'Отменить ожидание' }).click();
      await expect(enter).toBeEnabled();
      await expect(name).toHaveValue('Guest');
    } finally {
      await context.close();
    }
  },
);
