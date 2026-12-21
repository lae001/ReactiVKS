import { useId, useLayoutEffect, useRef } from 'react';

import { Button } from '@/shared/ui/button';

/**
 * Подтверждение необратимого действия в комнате. Кнопка подтверждения называет действие
 * тем же словом, что и исходная кнопка (ui-kit.md, раздел 6); Escape – отмена.
 */
export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  onCancel,
  onConfirm,
  busy = false,
  error = null,
  confirmVariant = 'destructive',
}: {
  title: string;
  text: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  /** Запрос уже отправлен: подтверждение отключено */
  busy?: boolean;
  /** Сообщение, если запрос не удался; диалог остается открытым для повтора */
  error?: string | null;
  /** Для безопасных действий (например, «Разрешаю анализ») – не красная кнопка */
  confirmVariant?: 'destructive' | 'default';
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    // Нативный модальный режим исключает из навигации и галерею, и нижнюю панель.
    dialog.showModal();
    cancelRef.current?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={textId}
      className="dark m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-xl border border-room-border bg-room-surface p-5 text-room-foreground backdrop:bg-room/70"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        } else if (event.key === 'Tab') {
          // В диалоге только две кнопки. Во время запроса доступна только отмена.
          event.preventDefault();
          const confirm = confirmRef.current;
          if (event.target === cancelRef.current && confirm && !confirm.disabled) confirm.focus();
          else cancelRef.current?.focus();
        }
      }}
    >
      <div className="flex flex-col gap-4 wrap-anywhere">
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
        <p id={textId} className="text-sm text-room-muted">
          {text}
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            ref={cancelRef}
            className="border border-room-border"
            variant="room"
            onClick={onCancel}
          >
            Отмена
          </Button>
          <Button ref={confirmRef} variant={confirmVariant} onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
