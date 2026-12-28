import { Check, Copy } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { Button, type buttonVariants } from '@/shared/ui/button';
import type { VariantProps } from 'class-variance-authority';

/** Копирование ссылки-приглашения; подтверждение тем же словом, что и действие. */
export function CopyLinkButton({
  url,
  label = 'Копировать ссылку',
  variant = 'outline',
  compact = false,
}: {
  url: string;
  label?: string;
  variant?: VariantProps<typeof buttonVariants>['variant'];
  compact?: boolean;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const hintId = useId();

  useEffect(() => {
    if (state === 'failed') {
      dialog.current?.showModal();
      return;
    }
    if (state !== 'copied') return;
    const t = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(t);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  const Icon = state === 'copied' ? Check : Copy;
  const caption = state === 'copied' ? 'Ссылка скопирована' : label;
  return (
    <>
      <Button
        type="button"
        variant={variant}
        size="sm"
        className={compact ? 'max-md:size-9 max-md:p-0' : undefined}
        onClick={copy}
        aria-live="polite"
        title={compact ? caption : undefined}
      >
        <Icon aria-hidden />
        <span className={compact ? 'max-md:sr-only' : undefined}>{caption}</span>
      </Button>
      {state === 'failed' && (
        <dialog
          ref={dialog}
          aria-labelledby={titleId}
          aria-describedby={hintId}
          className={`m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-card p-5 text-left whitespace-normal text-card-foreground shadow-lg backdrop:bg-room/70 ${variant === 'room' ? 'dark' : ''}`}
          onClose={() => setState('idle')}
        >
          <h2 id={titleId} className="text-lg font-semibold">
            Ссылка-приглашение
          </h2>
          <p id={hintId} className="mt-2 text-sm text-muted-foreground">
            Не удалось скопировать ссылку автоматически. Скопируйте её из поля ниже.
          </p>
          <input
            aria-label="Ссылка на встречу"
            readOnly
            value={url}
            onFocus={(event) => event.currentTarget.select()}
            className="mt-4 w-full rounded-md border border-input bg-background p-2 text-base text-foreground"
          />
          <Button type="button" className="mt-4" onClick={() => dialog.current?.close()}>
            Закрыть
          </Button>
        </dialog>
      )}
    </>
  );
}
