'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import {
  REPLY_LONG_PRESS_MS,
  REPLY_SWIPE_SLOP_PX,
  REPLY_SWIPE_THRESHOLD_PX,
  classifyReplySwipe,
  isReplyGestureBlockedTarget,
  isReplySwipeArmed,
  replySwipeOffset,
} from './chat-gestures';

type ReplyGestureState = {
  pointerId: number;
  startX: number;
  startY: number;
  phase: 'pending' | 'swipe' | 'dead';
  dx: number;
};

/**
 * Swipe-right (and touch long-press) on a bubble — WhatsApp Desktop/Mobile.
 * - Long-press (touch) → reactions when `onLongPress` is set, else reply.
 * - Swipe right → reply.
 * - Desktop hover buttons are separate (smile / reply).
 */
export function useReplyGesture(
  enabled: boolean,
  onSwipeReply: () => void,
  onLongPress?: () => void,
) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const stateRef = useRef<ReplyGestureState | null>(null);
  const longPressRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const swipeRef = useRef(onSwipeReply);
  swipeRef.current = onSwipeReply;
  const longPressCbRef = useRef(onLongPress);
  longPressCbRef.current = onLongPress;

  const clearLongPress = useCallback(() => {
    if (longPressRef.current !== null) {
      window.clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  }, []);

  useEffect(() => clearLongPress, [clearLongPress]);

  const reset = useCallback(() => {
    clearLongPress();
    stateRef.current = null;
    setDragging(false);
    setOffset(0);
  }, [clearLongPress]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (isReplyGestureBlockedTarget(event.target as Element | null)) return;
      longPressFiredRef.current = false;
      stateRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        phase: 'pending',
        dx: 0,
      };
      clearLongPress();
      if (event.pointerType !== 'mouse') {
        longPressRef.current = window.setTimeout(() => {
          longPressRef.current = null;
          const st = stateRef.current;
          if (!st || st.phase !== 'pending') return;
          longPressFiredRef.current = true;
          st.phase = 'dead';
          try {
            window.getSelection()?.removeAllRanges();
          } catch {
            /* ignore */
          }
          try {
            navigator.vibrate?.(8);
          } catch {
            /* ignore */
          }
          (longPressCbRef.current || swipeRef.current)();
        }, REPLY_LONG_PRESS_MS);
      }
    },
    [enabled, clearLongPress],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const st = stateRef.current;
      if (!st || st.pointerId !== event.pointerId || st.phase === 'dead') return;
      const dx = event.clientX - st.startX;
      const dy = event.clientY - st.startY;
      if (st.phase === 'pending') {
        const verdict = classifyReplySwipe(dx, dy);
        if (verdict === 'pending') return;
        if (Math.abs(dx) > REPLY_SWIPE_SLOP_PX || Math.abs(dy) > REPLY_SWIPE_SLOP_PX) {
          clearLongPress();
        }
        if (verdict === 'ignore') {
          st.phase = 'dead';
          return;
        }
        st.phase = 'swipe';
        setDragging(true);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          /* ignore */
        }
      }
      st.dx = dx;
      setOffset(replySwipeOffset(dx));
    },
    [clearLongPress],
  );

  const end = useCallback(
    (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
      const st = stateRef.current;
      if (!st || st.pointerId !== event.pointerId) return;
      const fire = !cancelled && st.phase === 'swipe' && isReplySwipeArmed(st.dx);
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
      reset();
      if (fire) swipeRef.current();
    },
    [reset],
  );

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => end(event, false),
    [end],
  );
  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => end(event, true),
    [end],
  );
  const onContextMenu = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (longPressFiredRef.current) event.preventDefault();
  }, []);

  return {
    offset,
    dragging,
    armed: dragging && offset >= REPLY_SWIPE_THRESHOLD_PX,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onContextMenu },
  };
}
