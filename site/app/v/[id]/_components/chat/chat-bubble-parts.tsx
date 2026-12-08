'use client';

import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

import { ChatReceiptTicks } from './ChatReceiptTicks';
import type { ChatDeliveryStatus } from './chat-types';

/** WhatsApp clock: "4:30 p. m." (no leading zero), same on every chat surface. */
export function formatChatClock(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return '';
  try {
    return new Intl.DateTimeFormat('es-VE', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

/**
 * WhatsApp bubble corners (current mobile): ~16px everywhere; the first bubble
 * of a run keeps a square top corner on the sender side so the pico/tail seals.
 */
export function chatBubbleRadius(isUser: boolean, groupedWithPrev: boolean): string {
  if (groupedWithPrev) return 'rounded-[16px]';
  return isUser ? 'rounded-[16px] rounded-tr-none' : 'rounded-[16px] rounded-tl-none';
}

/**
 * WhatsApp “pico” on the first bubble of a run.
 * Parent must be `relative overflow-visible`. Overlaps the square corner by 1px
 * so wallpaper never shows through the joint.
 */
export function ChatBubbleTail({ isUser }: { isUser: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 8 13"
      width="8"
      height="13"
      className={`pointer-events-none absolute top-0 z-[1] ${
        isUser ? '-right-[7px]' : '-left-[7px]'
      }`}
      data-chat-bubble-tail={isUser ? 'out' : 'in'}
    >
      {isUser ? (
        <path
          d="M5.188 1H0v11.193l6.467-8.625C7.526 2.156 6.958 1 5.188 1z"
          fill="var(--chat-bubble-out)"
          transform="translate(0 -1)"
        />
      ) : (
        <path
          d="M1.533 3.568 8 12.193V1H2.812C1.042 1 .474 2.156 1.533 3.568z"
          fill="var(--chat-bubble-in)"
          transform="translate(0 -1)"
        />
      )}
    </svg>
  );
}

type ChatBubbleMetaProps = {
  time: string;
  ticks?: ChatDeliveryStatus | null;
};

function MetaContent({ time, ticks }: ChatBubbleMetaProps) {
  return (
    <>
      {time ? <span>{time}</span> : null}
      {ticks ? <ChatReceiptTicks status={ticks} /> : null}
    </>
  );
}

const META_CLASS =
  'inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] tabular-nums leading-none text-[var(--chat-text-muted)]';

/**
 * Text + timestamp laid out like WhatsApp: the time sits on the last line of
 * the text when it fits, otherwise drops to its own line. An invisible copy of
 * the meta reserves the space; the visible one is pinned bottom-right.
 */
export function ChatBubbleTextWithMeta({
  children,
  time,
  ticks,
  className = '',
}: ChatBubbleMetaProps & { children: ReactNode; className?: string }) {
  return (
    <div className={`break-words ${className}`} data-chat-text="1">
      {children}
      <span aria-hidden className={`invisible pl-3 align-bottom ${META_CLASS}`}>
        <MetaContent time={time} ticks={ticks} />
      </span>
      <span className={`absolute bottom-[5px] right-[7px] ${META_CLASS}`} data-chat-meta="1">
        <MetaContent time={time} ticks={ticks} />
      </span>
    </div>
  );
}

/** Timestamp on its own row (voice notes, media or location without text). */
export function ChatBubbleMetaRow({ time, ticks }: ChatBubbleMetaProps) {
  return (
    <div className="mt-0.5 flex justify-end">
      <span className={META_CLASS} data-chat-meta="1">
        <MetaContent time={time} ticks={ticks} />
      </span>
    </div>
  );
}

/** Incoming "typing…" bubble with the WhatsApp shape. */
export function ChatTypingBubble({ groupedWithPrev = false }: { groupedWithPrev?: boolean }) {
  return (
    <div
      className={`relative overflow-visible bg-[var(--chat-bubble-in)] px-3.5 py-2.5 shadow-sm ${chatBubbleRadius(false, groupedWithPrev)}`}
    >
      {groupedWithPrev ? null : <ChatBubbleTail isUser={false} />}
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 animate-bounce rounded-full bg-[var(--chat-text-muted)] [animation-duration:900ms]" />
        <span className="h-2 w-2 animate-bounce rounded-full bg-[var(--chat-text-muted)] [animation-delay:120ms] [animation-duration:900ms]" />
        <span className="h-2 w-2 animate-bounce rounded-full bg-[var(--chat-text-muted)] [animation-delay:240ms] [animation-duration:900ms]" />
      </span>
    </div>
  );
}

/** Round "jump to latest" button WhatsApp shows when the thread is scrolled up. */
export function ChatJumpToLatest({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      data-chat-jump-latest="1"
      aria-label="Ir al mensaje más reciente"
      onClick={onClick}
      className="absolute bottom-3 right-3 z-30 inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--chat-card)] text-[var(--chat-text-muted)] shadow-[0_1px_3px_rgba(11,20,26,0.3)] transition active:scale-95"
    >
      <ChevronDown className="h-6 w-6" strokeWidth={2} aria-hidden />
    </button>
  );
}
