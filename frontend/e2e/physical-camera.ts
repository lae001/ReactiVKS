import { chromium, expect, type Page } from '@playwright/test';

import { expectConnected, startLocalMeeting } from './local-meeting.ts';
import { measureRemoteVideo } from './media-helpers.ts';

// Только ручной запуск. Отдельная временная БД, локальные auth, meeting и LiveKit.
// Не используем test runner, чтобы даже при ошибке не сохранились видео, скриншоты или trace.
const origin = 'http://localhost:5202';
const browserName = process.env.E2E_BUILTIN_CAMERA;
if (browserName !== 'chrome' && browserName !== 'chromium') {
  throw new Error('Для проверки встроенной камеры задайте E2E_BUILTIN_CAMERA=chrome или chromium');
}

async function restrictCapture(page: Page) {
  await page.context().grantPermissions(['camera'], { origin });
  await page.addInitScript((allowedOrigin) => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const probe = Object.assign(window, { cameraTracks: [] as MediaStreamTrack[] });
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (location.origin !== allowedOrigin || constraints?.audio || !constraints?.video) {
        throw new DOMException('Разрешена только локальная камера', 'NotAllowedError');
      }
      const devices = await navigator.mediaDevices.enumerateDevices();
      const camera = devices.find(
        (d) => d.kind === 'videoinput' && /^FaceTime HD Camera( |$)/i.test(d.label),
      );
      if (!camera?.deviceId) throw new DOMException('Нет встроенной камеры', 'NotAllowedError');
      // Даже при повторном запросе без deviceId не переключаемся на другую камеру.
      const options = constraints.video === true ? {} : constraints.video;
      const stream = await open({
        audio: false,
        video: { ...options, deviceId: { exact: camera.deviceId } },
      });
      if (stream.getVideoTracks()[0]?.getSettings().deviceId !== camera.deviceId) {
        stream.getTracks().forEach((track) => track.stop());
        throw new DOMException('Браузер выбрал другое устройство', 'NotAllowedError');
      }
      probe.cameraTracks.push(...stream.getVideoTracks());
      return stream;
    };
  }, origin);
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!path.startsWith('/api/v1/join/') && path !== '/api/v1/participants/me/rejoin') {
      return route.continue();
    }
    const response = await route.fetch({ maxRedirects: 0 });
    if (!response.ok()) return route.abort();
    const data = await response.json();
    const isLobby = route.request().method() === 'GET';
    if (
      (isLobby ? data : data.meeting)?.analysis_enabled !== false ||
      (!isLobby && !/^ws:\/\/(localhost|127\.0\.0\.1):\d+\/?$/.test(data.livekit_url))
    ) {
      return route.abort();
    }
    return route.fulfill({ response });
  });
}

function cameraState(page: Page) {
  return page.evaluate(() => {
    const { cameraTracks } = window as unknown as { cameraTracks: MediaStreamTrack[] };
    return {
      opened: cameraTracks.length,
      live: cameraTracks.filter((t) => t.readyState === 'live').length,
      enabled: cameraTracks.some((t) => t.readyState === 'live' && t.enabled && !t.muted),
    };
  });
}

async function checkCamera(host: Page, guest: Page) {
  const invite = await startLocalMeeting(host, origin);
  await restrictCapture(guest);
  await guest.goto(invite.href);
  await expect
    .poll(
      () =>
        guest
          .locator('video')
          .first()
          .evaluate((v: HTMLVideoElement) => v.videoWidth),
      {
        timeout: 15000,
        message: 'Нет превью FaceTime HD. Проверьте разрешение macOS для браузера.',
      },
    )
    .toBeGreaterThan(0);
  await guest.getByRole('button', { name: 'Выключить камеру' }).click();
  await expect.poll(() => cameraState(guest)).toMatchObject({ enabled: false });
  await guest.getByRole('button', { name: 'Включить камеру' }).click();
  await expect.poll(() => cameraState(guest)).toMatchObject({ enabled: true });
  await guest.getByLabel('Как вас представить').fill('Camera Test');
  await guest.getByRole('button', { name: 'Войти во встречу' }).click();
  await expectConnected(guest);
  const local = guest.locator('[data-lk-local-participant="true"][data-participant-identity]');
  const identity = await local.getAttribute('data-participant-identity');
  if (!identity) throw new Error('Не найден участник');
  const remote = host.locator('[data-lk-local-participant="false"][data-participant-identity]');
  const camera = guest.getByRole('button', { name: 'Камера', exact: true });
  const checkVideo = async (step: string) => {
    await expectConnected(guest);
    await expect(local).toHaveAttribute('data-participant-identity', identity);
    await expect(camera).toHaveAttribute('aria-pressed', 'true');
    await expect(guest.getByRole('button', { name: 'Микрофон', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect.poll(() => cameraState(guest)).toMatchObject({ live: 1, enabled: true });
    await expect(remote).toHaveAttribute('data-lk-video-muted', 'false');
    await expect(remote).toHaveAttribute('data-lk-audio-muted', 'true');
    const result = await measureRemoteVideo(host, identity);
    process.stdout.write(JSON.stringify({ step, ...result }) + '\n');
  };
  await checkVideo('вход');
  await guest.reload();
  await checkVideo('обновление с включённой камерой');
  await camera.click();
  await expect(camera).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => cameraState(guest)).toMatchObject({ enabled: false });
  await expect(remote).toHaveAttribute('data-lk-video-muted', 'true');
  await guest.reload();
  await expectConnected(guest);
  await expect(camera).toHaveAttribute('aria-pressed', 'false');
  await expect(remote).toHaveAttribute('data-lk-video-muted', 'true');
  await expect.poll(() => cameraState(guest)).toMatchObject({ opened: 0 });
  await camera.click();
  await checkVideo('повторное включение');
  await guest.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(guest.getByRole('heading', { name: 'Вы вышли из встречи' })).toBeVisible();
  await expect.poll(() => cameraState(guest)).toMatchObject({ live: 0 });
  await expect(remote).toHaveCount(0);
  await host.getByRole('button', { name: 'Завершить встречу' }).click();
  await host.getByRole('alertdialog').getByRole('button', { name: 'Завершить встречу' }).click();
}

const host = await chromium.launch({
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'],
});
try {
  const guest = await chromium.launch({
    channel: browserName === 'chrome' ? 'chrome' : undefined,
    headless: browserName === 'chrome',
    args: ['--mute-audio'],
  });
  try {
    const guestPage = await guest.newPage();
    guestPage.setDefaultTimeout(15000);
    await checkCamera(await host.newPage(), guestPage);
    process.stdout.write(
      browserName + ' ' + guest.version() + ' — камера освобождена после выхода\n',
    );
  } finally {
    await guest.close();
  }
} finally {
  await host.close();
}
