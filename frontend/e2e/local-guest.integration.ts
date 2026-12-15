import { expect, test, type Browser, type Page } from '@playwright/test';

import { expectConnected, startLocalMeeting } from './local-meeting';
import {
  expectRemoteAudio,
  expectRemoteVideo,
  joinAndMeasureFirstFrame,
  TRACK_PEER_CONNECTIONS,
} from './media-helpers';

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

test('превью не сдвигается, индикатор камеры учитывает настройку движения', async ({
  page,
  browserName,
}) => {
  await page.addInitScript(() => {
    const permission = new Promise<void>((resolve) => {
      document.addEventListener('allow-test-camera', () => resolve(), { once: true });
    });
    const open = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = async function (constraints) {
      if (constraints?.video) await permission;
      return open.call(this, constraints);
    };
  });
  await page.goto(localInvite());
  const status = page.getByRole('status').filter({ hasText: 'Включаем камеру' });
  const spinner = status.locator('svg');
  await expect(spinner).toBeVisible();
  // Установленный Firefox через BiDi сохраняет системное значение при emulateMedia.
  const systemMotion = browserName === 'firefox' && process.env.E2E_FIREFOX_PATH;
  const reduced = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (!systemMotion || reduced) {
    if (!systemMotion) await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(spinner).toHaveCSS('animation-name', 'none');
  }
  if (!systemMotion || !reduced) {
    if (!systemMotion) await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(spinner).toHaveCSS('animation-name', 'spin');
    await expect(spinner).toHaveCSS('animation-timing-function', 'linear');
    await expect(spinner).toHaveCSS('animation-duration', '1.4s');
  }
  const camera = page.getByRole('button', { name: /^(Включить|Выключить) камеру$/ });
  const top = () => camera.evaluate((button) => button.getBoundingClientRect().top);
  await expect(camera).toBeDisabled();
  await expect(camera).toHaveAttribute('aria-pressed', 'false');
  const before = await top();
  await page.evaluate(() => document.dispatchEvent(new Event('allow-test-camera')));
  await expect(camera).toBeEnabled();
  await expect(camera).toHaveAccessibleName('Выключить камеру');
  await expect(camera).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('meter')).toBeVisible();
  await expect(status).toHaveCount(0);
  expect(Math.abs((await top()) - before)).toBeLessThan(1);
});

test('комната тёмная до загрузки React и при проверке сессии, после перехода к входу фон светлый', async ({
  page,
}) => {
  // interactive наступает после разбора HTML, до запуска отложенного модуля приложения.
  await page.addInitScript(() => {
    document.addEventListener('readystatechange', () => {
      if (document.readyState === 'interactive') {
        document.documentElement.dataset.initialBackground = getComputedStyle(
          document.documentElement,
        ).backgroundColor;
      }
    });
  });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/auth/refresh', async (route) => {
    await pending;
    await route.continue();
  });
  const roomColor = 'rgb(18, 26, 32)';
  try {
    await page.goto(new URL('/room/test', localInvite()).href);
    await expect(page.locator('html')).toHaveAttribute('data-initial-background', roomColor);
    await expect(page.getByRole('status')).toHaveCSS('background-color', roomColor);
  } finally {
    release();
  }
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(245, 247, 248)');
});

async function fillGuestLobby(page: Page, invite: string) {
  await page.addInitScript(TRACK_PEER_CONNECTIONS);
  await page.goto(invite);
  const name = page.getByLabel('Как вас представить');
  await expect(page.getByRole('meter', { name: 'Уровень микрофона' })).toBeVisible();
  await name.pressSequentially('Media Test');
  await expect(name).toHaveValue('Media Test');
}

async function joinGuest(page: Page) {
  await fillGuestLobby(page, localInvite());
  await page.getByRole('button', { name: 'Войти во встречу' }).click();
  await expect(page).toHaveURL(/\/room\//);
  await expect(page.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
    timeout: 20_000,
  });
}

test('организатор и гость сохраняют связь и чат после обновления организатора', async ({
  page: org,
  browser,
}) => {
  await withLocalParticipants(org, browser, checkOrganizerReload);
});

async function joinWithoutDevices(guest: Page, invite: URL, name: string) {
  await guest.addInitScript(TRACK_PEER_CONNECTIONS);
  await guest.addInitScript(() => {
    MediaDevices.prototype.getUserMedia = async () => {
      document.documentElement.dataset.captureRequested = 'yes';
      throw new DOMException('Доступ запрещён', 'NotAllowedError');
    };
  });
  await guest.goto(invite.href);
  await expect(guest.getByRole('alert')).toContainText('не дал доступ к камере');
  await expect(guest.getByRole('alert')).toContainText('не дал доступ к микрофону');
  await expect(guest.getByRole('button', { name: 'Включить камеру' })).toBeVisible();
  await expect(guest.getByRole('button', { name: 'Включить микрофон' })).toBeVisible();
  await expect(guest.locator('html')).toHaveAttribute('data-capture-requested', 'yes');
  await guest.getByLabel('Как вас представить').pressSequentially(name);
  await guest.getByRole('button', { name: 'Войти во встречу' }).click();
  await expectConnected(guest);
  await expectRemoteMedia(guest);
}

test('гость без разрешений дважды обновляет ВК, а после выхода историю получает новый гость', async ({
  page: org,
  browser,
}) => {
  await withLocalParticipants(org, browser, async (host, guest) => {
    const invite = await startLocalMeeting(host, new URL(localInvite()).origin);
    await joinWithoutDevices(guest, invite, 'Guest Test');
    const chat = guest.getByRole('button', { name: /^Чат(,|$)/ });
    const message = 'reload test';
    await host.getByRole('button', { name: 'Чат', exact: true }).click();
    await chat.click();
    await guest.getByLabel('Сообщение').pressSequentially(message);
    await guest.getByRole('button', { name: 'Отправить' }).click();
    await expect(guest.getByRole('list').getByText(message, { exact: true })).toBeVisible();
    await expect(host.getByRole('list').getByText(message, { exact: true })).toBeVisible({
      timeout: 10000,
    });

    for (let i = 0; i < 2; i++) {
      await guest.reload();
      await expectConnected(guest);
      await expectRemoteMedia(guest);
      await chat.click();
      await expect(guest.getByRole('list').getByText(message, { exact: true })).toBeVisible();
      await expect(guest.locator('html')).not.toHaveAttribute('data-capture-requested', 'yes');
    }
    await guest.getByRole('button', { name: 'Выйти', exact: true }).click();
    await expect(guest.getByRole('heading', { name: 'Вы вышли из встречи' })).toBeVisible();
    // Воспроизводим переход из Edge в Яндекс Браузер, если установлены оба.
    // В остальных проектах новый участник получает отдельный чистый профиль.
    const project = test.info().project;
    const executablePath = project.name === 'edge' && process.env.E2E_YANDEX_PATH;
    const secondBrowser = executablePath
      ? await browser.browserType().launch({ ...project.use.launchOptions, executablePath })
      : undefined;
    const context = await (secondBrowser ?? browser).newContext();
    try {
      const fresh = await context.newPage();
      await joinWithoutDevices(fresh, invite, 'New Guest');
      await fresh.getByRole('button', { name: 'Чат', exact: true }).click();
      await expect(fresh.getByRole('list').getByText(message, { exact: true })).toBeVisible({
        timeout: 10000,
      });
    } finally {
      await context.close();
      await secondBrowser?.close();
    }
  });
});

test('при возврате по ссылке гость отказывается от анализа без смены участника', async ({
  page: org,
  browser,
}) => {
  await withLocalParticipants(org, browser, async (host, guest) => {
    const invite = await startLocalMeeting(host, new URL(localInvite()).origin, true);
    await fillGuestLobby(guest, invite.href);
    const enter = guest.getByRole('button', { name: 'Войти во встречу' });
    const toggle = guest.getByRole('button', { name: 'Анализ моих эмоций' });
    const self = guest.locator('[data-lk-local-participant="true"][data-participant-identity]');
    await guest.getByRole('radio', { name: /Разрешаю анализ/ }).check();
    await enter.click();
    await expectConnected(guest);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const identity = await self.getAttribute('data-participant-identity');
    if (!identity) throw new Error('Нет идентификатора гостя');
    await guest.goto(invite.href);
    await expect(guest.getByLabel('Как вас представить')).toHaveValue('Media Test');
    await expect(guest.getByRole('radio', { checked: true })).toHaveCount(0);
    await guest.getByRole('radio', { name: /Участвую без анализа/ }).check();
    const saved = guest.waitForResponse('**/api/v1/participants/me/consent');
    await enter.click();
    const response = await saved;
    expect(response.ok()).toBe(true);
    expect(await response.json()).toMatchObject({ consent_state: 'revoked' });
    await expectConnected(guest);
    await expect(self).toHaveAttribute('data-participant-identity', identity);
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await guest.reload();
    await expectConnected(guest);
    await expect(self).toHaveAttribute('data-participant-identity', identity);
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await host.getByRole('button', { name: 'Завершить встречу' }).click();
    await host.getByRole('alertdialog').getByRole('button', { name: 'Завершить встречу' }).click();
    await expect(guest.getByRole('heading', { name: 'Встреча завершена' })).toBeVisible({
      timeout: 20000,
    });
  });
});

async function withLocalParticipants(
  org: Page,
  browser: Browser,
  check: (host: Page, guest: Page) => Promise<void>,
) {
  test.skip(
    process.env.E2E_LOCAL_REGISTRATION !== '1',
    'Только временный локальный стенд с регистрацией',
  );
  // В WebKit захват микрофона зависит от других вкладок и от предыдущих тестов
  // в том же процессе. Каждый участник получает собственный экземпляр браузера.
  if (browser.browserType().name() === 'webkit') {
    const hostBrowser = await browser.browserType().launch();
    try {
      const guestBrowser = await browser.browserType().launch();
      try {
        const options = { permissions: ['camera', 'microphone'] };
        await check(await hostBrowser.newPage(options), await guestBrowser.newPage(options));
      } finally {
        await guestBrowser.close();
      }
    } finally {
      await hostBrowser.close();
    }
  } else {
    const guest = await browser.newPage();
    try {
      await check(org, guest);
    } finally {
      await guest.context().close();
    }
  }
}

async function checkOrganizerReload(org: Page, guest: Page) {
  const origin = new URL(localInvite()).origin;
  const invite = await startLocalMeeting(org, origin);
  await fillGuestLobby(guest, invite.href);
  await joinAndMeasureFirstFrame(guest);
  await expect(guest).toHaveURL(/\/room\//);
  await expectConnected(guest);
  await expectRemoteVideo(org, 'Media Test');
  await expectRemoteAudio(org, 'Media Test');
  await org.getByRole('button', { name: 'Чат', exact: true }).click();
  await guest.getByRole('button', { name: 'Чат', exact: true }).click();
  await expectRemoteAudio(guest, 'Host Test');
  await guest.getByLabel('Сообщение').pressSequentially('before');
  await guest.getByRole('button', { name: 'Отправить' }).click();
  const history = org.getByRole('list').getByText('before', { exact: true });
  await expect(history).toBeVisible();
  await org.reload();
  await expectConnected(org);
  await expectRemoteVideo(org, 'Media Test');
  await expectRemoteVideo(guest, 'Host Test');
  await expectRemoteAudio(org, 'Media Test');
  await expectRemoteAudio(guest, 'Host Test');
  await org.getByRole('button', { name: 'Чат', exact: true }).click();
  await expect(history).toBeVisible();
  await org.getByLabel('Сообщение').pressSequentially('after');
  await org.getByRole('button', { name: 'Отправить' }).click();
  await expect(guest.getByRole('list').getByText('after', { exact: true })).toBeVisible();
  await org.getByRole('button', { name: 'Завершить встречу' }).click();
  await org.getByRole('alertdialog').getByRole('button', { name: 'Завершить встречу' }).click();
  await expect(guest.getByRole('heading', { name: 'Встреча завершена' })).toBeVisible({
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

test('при обновлении нет даже краткого экрана выхода, а кнопка «Выйти» его показывает', async ({
  page,
}) => {
  await joinGuest(page);
  await expectRemoteMedia(page);
  // В новом документе до подключения галерея не должна мелькать под полосой состояния.
  await page.addInitScript(() => {
    function checkFrame() {
      const root = document.documentElement;
      if (document.body && document.readyState !== 'loading') {
        for (const layer of [root, document.body]) {
          if (getComputedStyle(layer).backgroundColor !== 'rgb(18, 26, 32)') {
            root.dataset.lightFrame = 'yes';
          }
        }
      }
      const state = document.querySelector<HTMLElement>('[data-testid="lk-state"]')?.dataset.state;
      if (state === 'connected') return;
      if (document.querySelector('[data-testid="lk-gallery"]')) root.dataset.earlyGallery = 'yes';
      const title = document.querySelector('h1');
      if (root.dataset.titleOffset && !title) root.dataset.titleMissing = 'yes';
      if (title?.textContent === 'Входим во встречу…') {
        const { x, width, top } = title.getBoundingClientRect();
        const offset = Math.round(top - innerHeight / 2);
        root.dataset.titleOffset ??= String(offset);
        if (
          Math.abs(x + width / 2 - innerWidth / 2) > 1 ||
          Math.abs(offset - Number(root.dataset.titleOffset)) > 1
        ) {
          root.dataset.titleMoved = 'yes';
        }
      }
      requestAnimationFrame(checkFrame);
    }
    requestAnimationFrame(checkFrame);
  });
  // Экран может появиться в старом документе, пока браузер загружает новый.
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('h1')?.textContent === 'Вы вышли из встречи') {
        sessionStorage.setItem('test.leftOnReload', 'yes');
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
    timeout: 25_000,
  });
  expect(await page.evaluate(() => sessionStorage.getItem('test.leftOnReload'))).toBeNull();
  const html = page.locator('html');
  await expect(html).not.toHaveAttribute('data-light-frame', 'yes');
  await expect(html).toHaveCSS('background-color', 'rgb(18, 26, 32)');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(18, 26, 32)');
  await expect(html).toHaveAttribute('data-title-offset', /^-?\d+$/);
  await expect(html).not.toHaveAttribute('data-title-moved', 'yes');
  await expect(html).not.toHaveAttribute('data-title-missing', 'yes');
  await expect(html).not.toHaveAttribute('data-early-gallery', 'yes');
  await expectRemoteMedia(page);
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Вы вышли из встречи' })).toBeVisible();
});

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

test('при нуле отправленных аудиопакетов новый захват возможен только по кнопке', async ({
  page,
}) => {
  await page.addInitScript(() => {
    // Подменяем только показания счётчика отправителя. Захват и сам звонок настоящие.
    const probe = Object.assign(window, { zeroAudioPackets: true, micStarts: 0 });
    const stats = RTCRtpSender.prototype.getStats;
    RTCRtpSender.prototype.getStats = async function () {
      const report = await stats.call(this);
      if (probe.zeroAudioPackets && this.track?.kind === 'audio') {
        const simulated = new Map();
        report.forEach((entry, id) => {
          simulated.set(id, entry.type === 'outbound-rtp' ? { ...entry, packetsSent: 0 } : entry);
        });
        return simulated;
      }
      return report;
    };
    const open = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = function (constraints) {
      if (constraints?.audio) probe.micStarts++;
      return open.call(this, constraints);
    };
  });
  await joinGuest(page);
  const restart = page.getByRole('button', { name: 'Перезапустить микрофон' });
  const requests = () => page.evaluate(() => (window as Window & { micStarts?: number }).micStarts);
  await expect(restart).toBeVisible({ timeout: 15_000 });
  expect(await requests()).toBe(2); // лобби и комната
  await page.evaluate(() => {
    Object.assign(window, { zeroAudioPackets: false });
  });
  await restart.click();
  await expect.poll(requests).toBe(3);
  await expect(restart).toBeHidden();
  await expect.poll(() => outboundAudioPackets(page)).toBeGreaterThan(0);
  await expectRemoteMedia(page);
  await page.getByRole('button', { name: 'Выйти', exact: true }).click();
});

async function simulateMicPause(page: Page) {
  // Firefox не доставляет синтетический mute объекту MediaStreamTrack.
  // Передаём событие подписчикам через EventTarget. Отправителем управляет сам LiveKit.
  await page.addInitScript(() => {
    const open = MediaDevices.prototype.getUserMedia;
    const probe = Object.assign(window, { micRequests: 0 });
    MediaDevices.prototype.getUserMedia = async function (constraints) {
      if (constraints?.audio) probe.micRequests++;
      const stream = await open.call(this, constraints);
      for (const mic of stream.getAudioTracks()) {
        const events = new EventTarget();
        const target: EventTarget = mic;
        const listen = target.addEventListener.bind(target);
        const remove = target.removeEventListener.bind(target);
        target.addEventListener = (name, handler, options) => {
          listen(name, handler, options);
          if (name === 'mute' || name === 'unmute') events.addEventListener(name, handler, options);
        };
        target.removeEventListener = (name, handler, options) => {
          remove(name, handler, options);
          events.removeEventListener(name, handler, options);
        };
        document.addEventListener(
          'pause-mic',
          () => {
            if (mic.readyState !== 'live') return;
            Object.defineProperty(mic, 'muted', { configurable: true, value: true });
            events.dispatchEvent(new Event('mute'));
            document.addEventListener(
              'restore-mic',
              () => {
                Reflect.deleteProperty(mic, 'muted');
                events.dispatchEvent(new Event('unmute'));
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
      return stream;
    };
  });
}

function outboundAudioPackets(page: Page): Promise<number | null> {
  return page.evaluate(async () => {
    const { __pcs } = window as unknown as { __pcs: RTCPeerConnection[] };
    const sender = __pcs.flatMap((pc) => pc.getSenders()).find((s) => s.track?.kind === 'audio');
    if (!sender) return null;
    const stats = await sender.getStats();
    let count = 0;
    stats.forEach((s) => {
      if (s.type === 'outbound-rtp' && s.kind === 'audio') count += s.packetsSent ?? 0;
    });
    return count;
  });
}

test('браузер приостановил захват и вернул микрофон без повторного запроса', async ({ page }) => {
  await simulateMicPause(page);
  await joinGuest(page);
  await expectRemoteMedia(page);
  const requests = () =>
    page.evaluate(() => (window as Window & { micRequests?: number }).micRequests);
  const packets = () => outboundAudioPackets(page);
  const before = await requests();
  expect(before).toBeGreaterThan(0);
  await expect.poll(packets, { timeout: 10000 }).toBeGreaterThan(0);
  await page.evaluate(() => document.dispatchEvent(new Event('pause-mic')));
  const blocked = page.getByText(/Браузер приостановил микрофон/);
  await expect(blocked).toBeVisible({ timeout: 12000 });
  await expect(page.getByText('Перезапустить микрофон')).toHaveCount(0);
  await expect.poll(packets).toBeNull();
  await page.evaluate(() => document.dispatchEvent(new Event('restore-mic')));
  await expect(blocked).toHaveCount(0);
  await expect.poll(packets).toBeGreaterThan(0);
  const first = await packets();
  await expect.poll(packets).toBeGreaterThan(first!);
  expect(await requests()).toBe(before);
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
