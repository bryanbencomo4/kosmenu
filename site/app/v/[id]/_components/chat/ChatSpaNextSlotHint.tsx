'use client';

import { useSpaNextSlot } from './use-spa-next-slot';

type Props = {
  comercioId: string | null | undefined;
  productId: string;
  /** Compact line under price on cards. */
  compact?: boolean;
};

export function ChatSpaNextSlotHint({
  comercioId,
  productId,
  compact = false,
}: Props) {
  const state = useSpaNextSlot({
    enabled: Boolean(comercioId),
    comercioId,
    productId,
  });

  if (state.status === 'idle') return null;

  if (state.status === 'loading') {
    return (
      <p
        className={
          compact
            ? 'mt-1 text-[11px] text-[var(--chat-text-muted)]'
            : 'mt-2 text-[12px] text-[var(--chat-text-muted)]'
        }
        data-chat-spa-slot="loading"
      >
        Consultando horarios…
      </p>
    );
  }

  if (state.status === 'error') {
    return (
      <p
        className={
          compact
            ? 'mt-1 text-[11px] leading-snug text-amber-700 dark:text-amber-200'
            : 'mt-2 text-[12px] leading-snug text-amber-700 dark:text-amber-200'
        }
        data-chat-spa-slot="error"
      >
        {state.message} Puedes solicitar cita y proponer otro horario.
      </p>
    );
  }

  if (state.status === 'none') {
    return (
      <p
        className={
          compact
            ? 'mt-1 text-[11px] leading-snug text-[var(--chat-text-muted)]'
            : 'mt-2 text-[12px] leading-snug text-[var(--chat-text-muted)]'
        }
        data-chat-spa-slot="none"
      >
        Sin horarios libres en los próximos días. Solicita cita y te ofrecemos
        alternativas.
      </p>
    );
  }

  return (
    <div
      className={compact ? 'mt-1 space-y-0.5' : 'mt-2 space-y-1'}
      data-chat-spa-slot="ok"
    >
      <p
        className={
          compact
            ? 'text-[11px] font-medium leading-snug text-[var(--chat-text)]'
            : 'text-[12.5px] font-medium leading-snug text-[var(--chat-text)]'
        }
      >
        {state.label}
      </p>
      <p
        className={
          compact
            ? 'text-[10.5px] leading-snug text-[var(--chat-text-muted)]'
            : 'text-[11.5px] leading-snug text-[var(--chat-text-muted)]'
        }
      >
        {state.disclaimer}
        {state.pendingOverlap
          ? ' Hay otras solicitudes en revisión para ese horario.'
          : ''}
      </p>
    </div>
  );
}
