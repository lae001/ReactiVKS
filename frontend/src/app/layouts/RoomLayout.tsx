import { type ReactNode, useLayoutEffect } from 'react';

/** Тёмная подложка остаётся под галереей при смене экранов и обновлении вкладки. */
export function RoomLayout({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.dataset.roomPage = '';
    return () => {
      delete html.dataset.roomPage;
    };
  }, []);

  return children;
}
