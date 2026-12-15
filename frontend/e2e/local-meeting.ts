import { expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

import { TRACK_PEER_CONNECTIONS } from './media-helpers.ts';

export function expectConnected(page: Page) {
  return expect(page.getByTestId('lk-state')).toHaveAttribute('data-state', 'connected', {
    timeout: 25_000,
  });
}

/** Новая локальная встреча, по умолчанию без анализа эмоций, отдельная учётная запись на каждый запуск. */
export async function startLocalMeeting(org: Page, origin: string, analysisEnabled = false) {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw new Error('Нужен локальный стенд');
  await org.addInitScript(TRACK_PEER_CONNECTIONS);
  await org.goto(origin + '/register');
  await org.getByLabel('Имя', { exact: true }).pressSequentially('Host Test');
  await org.getByLabel('Электронная почта').pressSequentially(randomUUID() + '@example.invalid');
  await org.getByLabel('Пароль', { exact: true }).pressSequentially(randomUUID() + 'A2');
  await org.getByRole('button', { name: 'Создать аккаунт' }).click();
  await org.getByRole('link', { name: /Запланировать/ }).click();
  await org.getByLabel('Название', { exact: true }).pressSequentially('Reload');
  await org.getByRole('checkbox', { name: /Анализировать эмоции/ }).setChecked(analysisEnabled);
  await org.getByRole('button', { name: 'Создать и получить ссылку' }).click();
  const invite = new URL((await org.locator('p.break-all').innerText()).trim());
  expect(invite.origin).toBe(origin);
  await org.getByRole('link', { name: 'Открыть карточку' }).click();
  await org.getByRole('button', { name: 'Начать встречу' }).click();
  await expectConnected(org);
  return invite;
}
