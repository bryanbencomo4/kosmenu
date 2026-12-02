'use client';

import { Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** WhatsApp Desktop quick reactions (exact set + order). */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

/** Extra set revealed by the "+" affordance. */
export const MORE_REACTIONS = [
  '😀',
  '😍',
  '🥰',
  '😘',
  '😜',
  '🤔',
  '😮‍💨',
  '😤',
  '🤯',
  '👏',
  '🙌',
  '💪',
  '🔥',
  '✨',
  '⭐',
  '🎉',
  '💯',
  '✅',
  '🍕',
  '🍔',
] as const;

type ChatReactionPickerProps = {
  align?: 'start' | 'end';
  onPick: (emoji: string) => void;
  onClose: () => void;
};

/**
 * Floating reaction bar matching WhatsApp Desktop dark theme:
 * dark charcoal pill, 6 quick emojis, then "+" for more.
 */
export function ChatReactionPicker({
  align = 'start',
  onPick,
  onClose,
}: ChatReactionPickerProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDoc = (event: MouseEvent | TouchEvent) => {
      const el = rootRef.current;
      if (!el) return;
      if (event.target instanceof Node && el.contains(event.target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('touchstart', onDoc, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('touchstart', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={rootRef}
      className={[
        'absolute z-30 -top-12 flex flex-col items-stretch gap-1.5',
        align === 'end' ? 'right-0' : 'left-0',
      ].join(' ')}
      data-chat-reaction-picker="1"
      role="dialog"
      aria-label="Reaccionar"
    >
      <div
        className="flex items-center gap-0.5 rounded-full border px-1.5 py-1 shadow-xl"
        style={{
          backgroundColor: '#233138',
          borderColor: 'rgba(255,255,255,0.12)',
        }}
      >
        {QUICK_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className="grid h-9 w-9 place-items-center rounded-full text-[22px] leading-none transition hover:bg-[rgba(255,255,255,0.08)] active:scale-95"
            onClick={(e) => {
              e.stopPropagation();
              onPick(emoji);
            }}
            aria-label={`Reaccionar con ${emoji}`}
            data-chat-reaction-emoji={emoji}
          >
            {emoji}
          </button>
        ))}
        <button
          type="button"
          className="ml-0.5 grid h-8 w-8 place-items-center rounded-full text-[#E9EDEF] transition hover:bg-[rgba(255,255,255,0.08)]"
          aria-label={moreOpen ? 'Cerrar más reacciones' : 'Más reacciones'}
          aria-expanded={moreOpen}
          data-chat-reaction-more="1"
          onClick={(e) => {
            e.stopPropagation();
            setMoreOpen((v) => !v);
          }}
        >
          <Plus className="h-4 w-4" strokeWidth={2.4} />
        </button>
      </div>

      {moreOpen ? (
        <div
          className="grid max-h-40 w-[min(100vw-2rem,16.5rem)] grid-cols-5 gap-0.5 overflow-y-auto rounded-2xl border p-1.5 shadow-xl"
          style={{
            backgroundColor: '#233138',
            borderColor: 'rgba(255,255,255,0.12)',
          }}
          data-chat-reaction-more-panel="1"
        >
          {MORE_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="grid h-9 w-9 place-items-center rounded-full text-[20px] leading-none transition hover:bg-[rgba(255,255,255,0.08)] active:scale-95"
              onClick={(e) => {
                e.stopPropagation();
                onPick(emoji);
              }}
              aria-label={`Reaccionar con ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
