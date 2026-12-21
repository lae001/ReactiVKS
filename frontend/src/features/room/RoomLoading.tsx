import { useLocation } from 'react-router';

import { readRoomEntry, type RoomEntry } from '@/shared/lib/room-entry';

import { CancelLink } from './CancelLink';

/** Сохраняем положение заголовка и отмены от проверки сессии до подключения LiveKit. */
export function RoomLoading({ role }: { role?: RoomEntry['role'] }) {
  const location = useLocation();
  return (
    <div
      role="status"
      className="fixed inset-0 flex flex-col items-center justify-center gap-5 bg-room px-4 font-sans text-room-foreground"
    >
      <h1 className="text-xl font-medium">Входим во встречу…</h1>
      <CancelLink role={role ?? readRoomEntry(location.state)?.role} />
    </div>
  );
}
