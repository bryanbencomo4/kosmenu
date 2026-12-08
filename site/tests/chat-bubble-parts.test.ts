import { describe, expect, it } from 'vitest';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Vitest compiles component JSX with the classic runtime.
(globalThis as { React?: typeof React }).React = React;

import {
  ChatBubbleTail,
  ChatBubbleTextWithMeta,
  chatBubbleRadius,
  formatChatClock,
} from '../app/v/[id]/_components/chat/chat-bubble-parts';

describe('WhatsApp bubble geometry', () => {
  it('formats the clock without a leading zero, like WhatsApp', () => {
    const ts = new Date(2026, 10, 29, 4, 5).getTime();
    const label = formatChatClock(ts);
    expect(label).toMatch(/^4:05\s?/);
    expect(label).not.toMatch(/^04/);
    expect(formatChatClock(0)).toBe('');
    expect(formatChatClock(undefined)).toBe('');
  });

  it('squares only the tail corner on the first bubble of a run', () => {
    expect(chatBubbleRadius(false, false)).toContain('rounded-tl-none');
    expect(chatBubbleRadius(true, false)).toContain('rounded-tr-none');
    expect(chatBubbleRadius(true, true)).toBe('rounded-[16px]');
    expect(chatBubbleRadius(false, true)).toBe('rounded-[16px]');
    expect(chatBubbleRadius(false, false)).toContain('rounded-[16px]');
  });

  it('draws the tail on the sender side', () => {
    expect(renderToStaticMarkup(createElement(ChatBubbleTail, { isUser: true }))).toContain(
      'data-chat-bubble-tail="out"',
    );
    expect(renderToStaticMarkup(createElement(ChatBubbleTail, { isUser: false }))).toContain(
      'data-chat-bubble-tail="in"',
    );
  });

  it('reserves inline space for the time and pins the visible one bottom-right', () => {
    const out = renderToStaticMarkup(
      createElement(ChatBubbleTextWithMeta, { time: '4:05 p. m.', ticks: 'read' }, 'hola'),
    );
    expect(out).toMatch(/aria-hidden="true" class="invisible/);
    expect(out).toMatch(/absolute bottom-\[5px\] right-\[7px\]/);
    expect(out.match(/4:05 p\. m\./g)).toHaveLength(2);
    expect(out.match(/data-chat-receipt="read"/g)).toHaveLength(2);
  });
});
