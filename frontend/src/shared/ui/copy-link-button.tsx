import { Check, Copy, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';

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

  useEffect(() => {
    if (state === 'idle') return;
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

  const Icon = state === 'copied' ? Check : state === 'failed' ? TriangleAlert : Copy;
  const caption =
    state === 'copied'
      ? 'Ссылка скопирована'
      : state === 'failed'
        ? 'Не удалось – скопируйте вручную'
        : label;
  return (
    <Button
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
  );
}
