import type { ComponentType } from 'react';
import { Navigate, type RouteObject } from 'react-router';

import { AppLayout } from '@/app/layouts/AppLayout';
import { AuthLayout } from '@/app/layouts/AuthLayout';
import { RoomLayout } from '@/app/layouts/RoomLayout';
import { GuestOnly, RequireAuth, RequireRole, RequireRoomAccess } from '@/features/auth/guards';
import { RoomLoading } from '@/features/room/RoomLoading';
import { NotFoundPage } from '@/pages/NotFoundPage';

const pageLoading = (
  <div className="grid min-h-dvh place-items-center text-sm text-muted-foreground" role="status">
    Загружаем страницу…
  </div>
);

function page(path: string, load: () => Promise<ComponentType>): RouteObject {
  return {
    path,
    lazy: async () => ({ Component: await load() }),
    hydrateFallbackElement: pageLoading,
  };
}

/**
 * Маршруты приложения (docs/frontend/README.md). Страницы организатора закрыты RequireAuth,
 * /admin – еще и RequireRole('admin'); /login и /register доступны только без сессии (GuestOnly).
 * Формы, лобби, карточка с отчётом и комната загружаются при переходе на их маршрут.
 */
export const routes: RouteObject[] = [
  { index: true, element: <Navigate to="/meetings" replace /> },
  {
    element: <AuthLayout />,
    children: [
      page(
        'reset-password',
        async () => (await import('@/pages/ResetPasswordPage')).ResetPasswordPage,
      ),
    ],
  },
  {
    element: <GuestOnly />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          page('login', async () => (await import('@/pages/LoginPage')).LoginPage),
          page('register', async () => (await import('@/pages/RegisterPage')).RegisterPage),
        ],
      },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          page('meetings', async () => (await import('@/pages/MeetingsPage')).MeetingsPage),
          page('meetings/new', async () => (await import('@/pages/MeetingNewPage')).MeetingNewPage),
          page('meetings/:id', async () => (await import('@/pages/MeetingPage')).MeetingPage),
          page('settings', async () => (await import('@/pages/SettingsPage')).SettingsPage),
          {
            element: <RequireRole roles={['admin']} />,
            children: [page('admin', async () => (await import('@/pages/AdminPage')).AdminPage)],
          },
        ],
      },
    ],
  },
  {
    element: (
      <RoomLayout>
        <RequireRoomAccess />
      </RoomLayout>
    ),
    hydrateFallbackElement: (
      <RoomLayout>
        <RoomLoading />
      </RoomLayout>
    ),
    children: [
      {
        path: 'room/:meetingId',
        lazy: async () => ({ Component: (await import('@/pages/RoomPage')).default }),
      },
    ],
  },
  page('j/:inviteCode', async () => (await import('@/pages/JoinPage')).JoinPage),
  ...(import.meta.env.DEV
    ? [
        page('dev/ui', async () => (await import('@/pages/dev/UiKitPage')).default),
        page('dev/livekit', async () => (await import('@/pages/dev/LivekitSandboxPage')).default),
      ]
    : []),
  { path: '*', element: <NotFoundPage /> },
];
