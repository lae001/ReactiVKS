import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';

import { routes } from '@/app/routes';
import { AuthProvider } from '@/features/auth/AuthProvider';

const router = createBrowserRouter(routes);
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

/** Корневой компонент: кэш запросов, сессия, маршруты. */
export function App() {
  useLayoutEffect(() => {
    // После первого рендера фон задаёт маршрут, в том числе при переходе из ВК в кабинет.
    delete document.documentElement.dataset.roomBoot;
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  );
}
