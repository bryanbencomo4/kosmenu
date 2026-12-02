'use client';

import { Reply, Smile } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';

import { ChatReactionPicker } from './ChatReactionPicker';
import { REPLY_SWIPE_THRESHOLD_PX } from './chat-gestures';
import { useReplyGesture } from './chat-reply-gesture';
import type { ChatReaction } from './chat-types';

type ChatBubbleInteractionShellProps = {
  isUser: boolean;
  /** Bubble body (tail, text, voice, media…). */
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onReply?: () => void;
  onReact?: (emoji: string) => void;
  reactions?: ChatReaction[] | null;
  /** Disable gestures (e.g. system / busy). */
  disabled?: boolean;
};

function HoverActions({
  isUser,
  reactEnabled,
  replyEnabled,
  onReply,
  onToggleReact,
}: {
  isUser: boolean;
  reactEnabled: boolean;
  replyEnabled: boolean;
  onReply?: () => void;
  onToggleReact: () => void;
}) {
  if (!reactEnabled && !replyEnabled) return null;
  return (
    <div
      className={[
        'pointer-events-none absolute top-1/2 z-20 flex -translate-y-1/2 items-center gap-0.5',
        'opacity-0 transition-opacity duration-100',
        'group-hover/msg:pointer-events-auto group-hover/msg:opacity-100',
        'focus-within:pointer-events-auto focus-within:opacity-100',
        // Rail is on the bubble edge; offset a hair outward.
        isUser ? 'right-0.5' : 'left-0.5',
      ].join(' ')}
      data-chat-hover-actions="1"
    >
      {reactEnabled ? (
        <button
          type="button"
          aria-label="Reaccionar a este mensaje"
          title="Reaccionar"
          className="grid h-8 w-8 place-items-center rounded-full text-[var(--chat-text-muted)] hover:bg-[color-mix(in_srgb,var(--chat-text)_12%,transparent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--chat-send)]"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--chat-bg) 55%, transparent)',
          }}
          onClick={(e) => {
            e.stopPropagation();
            onToggleReact();
          }}
          data-chat-react-button="1"
        >
          <Smile className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden />
        </button>
      ) : null}
      {replyEnabled ? (
        <button
          type="button"
          aria-label="Responder a este mensaje"
          title="Responder"
          className="grid h-8 w-8 place-items-center rounded-full text-[var(--chat-text-muted)] hover:bg-[color-mix(in_srgb,var(--chat-text)_12%,transparent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--chat-send)]"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--chat-bg) 55%, transparent)',
          }}
          onClick={(e) => {
            e.stopPropagation();
            onReply?.();
          }}
          data-chat-reply-button="1"
        >
          <Reply className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

/**
 * WhatsApp bubble chrome: full-row hover hit target, smile + reply glued to the
 * bubble via zero-width edge rails (absolute `left-full` on a fit-content box
 * incorrectly inflated the cluster and parked icons at the far edge).
 */
export function ChatBubbleInteractionShell({
  isUser,
  children,
  className = '',
  style,
  onReply,
  onReact,
  reactions = null,
  disabled = false,
}: ChatBubbleInteractionShellProps) {
  const replyEnabled = Boolean(onReply) && !disabled;
  const reactEnabled = Boolean(onReact) && !disabled;
  const [reactionOpen, setReactionOpen] = useState(false);

  const gesture = useReplyGesture(
    replyEnabled || reactEnabled,
    () => onReply?.(),
    reactEnabled ? () => setReactionOpen(true) : undefined,
  );

  const hoverActions = (
    <HoverActions
      isUser={isUser}
      reactEnabled={reactEnabled}
      replyEnabled={replyEnabled}
      onReply={onReply}
      onToggleReact={() => setReactionOpen((open) => !open)}
    />
  );

  return (
    <>
      <div
        className={[
          'group/msg relative flex w-full',
          isUser ? 'justify-end' : 'justify-start',
        ].join(' ')}
        data-chat-msg-row="1"
      >
        <div
          className="relative flex w-fit max-w-full items-center"
          data-chat-bubble-cluster="1"
        >
          {replyEnabled ? (
            <span
              aria-hidden
              className="pointer-events-none absolute top-1/2 z-[1] grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-[var(--chat-text-muted)]"
              style={{
                [isUser ? 'right' : 'left']: '100%',
                marginLeft: isUser ? undefined : '0.35rem',
                marginRight: isUser ? '0.35rem' : undefined,
                opacity: Math.min(1, gesture.offset / REPLY_SWIPE_THRESHOLD_PX),
                transform: `translateY(-50%) scale(${
                  gesture.armed
                    ? 1.15
                    : 0.7 + 0.3 * Math.min(1, gesture.offset / REPLY_SWIPE_THRESHOLD_PX)
                })`,
                backgroundColor: gesture.armed
                  ? 'color-mix(in srgb, var(--chat-send) 22%, transparent)'
                  : 'color-mix(in srgb, var(--chat-text) 8%, transparent)',
                color: gesture.armed ? 'var(--chat-send)' : undefined,
              }}
              data-chat-reply-icon="1"
            >
              <Reply className="h-4 w-4" strokeWidth={2.1} />
            </span>
          ) : null}

          {/* Outgoing: rail before the bubble (icons to the left). */}
          {isUser ? (
            <div
              className="relative w-0 shrink-0 self-center"
              data-chat-hover-rail="before"
              aria-hidden={!reactEnabled && !replyEnabled}
            >
              {hoverActions}
            </div>
          ) : null}

          <div
            className={[
              'relative',
              replyEnabled ? 'touch-pan-y' : '',
              gesture.dragging ? 'select-none' : '',
              gesture.dragging ? '' : 'transition-transform duration-150 ease-out',
              className,
            ]
              .filter(Boolean)
              .join(' ')}
            style={{
              ...style,
              ...(gesture.offset > 0
                ? { transform: `translateX(${gesture.offset}px)` }
                : undefined),
            }}
            data-chat-bubble="1"
            {...(replyEnabled || reactEnabled ? gesture.handlers : {})}
          >
            {reactionOpen && reactEnabled ? (
              <ChatReactionPicker
                align={isUser ? 'end' : 'start'}
                onPick={(emoji) => {
                  setReactionOpen(false);
                  onReact?.(emoji);
                }}
                onClose={() => setReactionOpen(false)}
              />
            ) : null}
            {children}
          </div>

          {/* Incoming: rail after the bubble (icons to the right). */}
          {!isUser ? (
            <div
              className="relative w-0 shrink-0 self-center"
              data-chat-hover-rail="after"
              aria-hidden={!reactEnabled && !replyEnabled}
            >
              {hoverActions}
            </div>
          ) : null}
        </div>
      </div>

      {reactions && reactions.length > 0 ? (
        <div
          className={[
            '-mt-1.5 flex flex-wrap gap-1 px-1',
            isUser ? 'justify-end' : 'justify-start',
          ].join(' ')}
          data-chat-reactions="1"
        >
          {reactions.map((r) => (
            <button
              key={`${r.party}-${r.emoji}`}
              type="button"
              className="inline-flex h-6 min-w-6 items-center justify-center rounded-full border border-[var(--chat-card-border)] bg-[var(--chat-card)] px-1.5 text-[13px] shadow-sm"
              aria-label={`Reacción ${r.emoji}`}
              onClick={() => onReact?.(r.emoji)}
            >
              {r.emoji}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** Toggle a party's emoji on a reaction list (WhatsApp: one emoji per party). */
export function toggleChatReaction(
  prev: ChatReaction[] | null | undefined,
  emoji: string,
  party: ChatReaction['party'] = 'consumer',
): ChatReaction[] {
  const list = prev || [];
  const same = list.find((r) => r.party === party && r.emoji === emoji);
  if (same) return list.filter((r) => !(r.party === party && r.emoji === emoji));
  return [...list.filter((r) => r.party !== party), { emoji, party, at: Date.now() }];
}
