import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';

import { refreshSession, setSession } from '@/shared/api/session';
import { mockNoSession, organizer, tokenResponse } from '@/test/api-mocks';

import { AuthProvider } from './AuthProvider';

it('при истечении сессии удаляет кэш профиля и встреч предыдущего пользователя', async () => {
  const client = new QueryClient();
  setSession(tokenResponse(organizer));
  client.setQueryData(['profile'], organizer);
  client.setQueryData(['meetings'], ['Встреча']);
  mockNoSession();
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>{null}</AuthProvider>
    </QueryClientProvider>,
  );
  await act(async () => {
    await refreshSession();
  });
  expect(client.getQueryData(['profile'])).toBeUndefined();
  expect(client.getQueryData(['meetings'])).toBeUndefined();
});
