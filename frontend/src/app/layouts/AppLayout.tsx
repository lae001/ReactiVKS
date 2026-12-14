import { Settings, Shield, Video } from 'lucide-react';
import { NavLink, Outlet, useNavigate } from 'react-router';

import { useAuth } from '@/features/auth/auth-context';

import { paths } from '@/shared/config/routes';
import { cn } from '@/shared/lib/utils';
import { Wordmark } from '@/shared/ui/brand';
import { Button } from '@/shared/ui/button';

const nav = [
  { to: paths.meetings, label: 'Встречи', icon: Video, end: false, adminOnly: false },
  { to: paths.settings, label: 'Настройки', icon: Settings, end: true, adminOnly: false },
  { to: paths.admin, label: 'Администрирование', icon: Shield, end: true, adminOnly: true },
];

/** Каркас страниц организатора и администратора: шапка с навигацией и область контента. */
export function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === 'admin';
  const items = nav.filter((item) => !item.adminOnly || isAdmin);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:gap-4 md:px-6 lg:gap-8">
          <NavLink to={paths.meetings} aria-label="ReactiVKS – к списку встреч">
            <Wordmark />
          </NavLink>
          <nav className="flex flex-1 items-center gap-1" aria-label="Основная навигация">
            {items.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'inline-flex h-9 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground sm:px-3',
                    isActive && 'bg-accent text-accent-foreground',
                  )
                }
              >
                <Icon className="size-4" aria-hidden />
                <span className="sr-only md:not-sr-only">{label}</span>
              </NavLink>
            ))}
          </nav>
          {user ? (
            <span className="hidden max-w-48 truncate text-sm text-muted-foreground md:block">
              {user.display_name}
            </span>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              // выход не должен зависеть от ответа сервера: сессия на устройстве забывается в любом случае
              logout()
                .catch(() => undefined)
                .finally(() => void navigate(paths.login, { replace: true }));
            }}
          >
            Выйти
          </Button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 md:px-6 md:py-10">
        <Outlet />
      </main>
    </div>
  );
}
