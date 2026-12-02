import { describe, expect, it } from 'vitest';

import {
  chatThemeVars,
  CHAT_THEME_DARK,
  CHAT_THEME_LIGHT,
  resolvePreferredChatTheme,
} from '../app/v/[id]/_components/chat/chat-theme';

describe('chat theme', () => {
  it('resolves stored preference over system', () => {
    expect(resolvePreferredChatTheme('dark', false)).toBe('dark');
    expect(resolvePreferredChatTheme('light', true)).toBe('light');
    expect(resolvePreferredChatTheme(null, true)).toBe('dark');
    expect(resolvePreferredChatTheme(null, false)).toBe('light');
  });

  it('exposes messaging palette tokens', () => {
    expect(CHAT_THEME_LIGHT.bg.toLowerCase()).toBe('#efeae2');
    expect(CHAT_THEME_LIGHT.bubbleOut.toLowerCase()).toBe('#d9fdd3');
    expect(CHAT_THEME_DARK.sidebar.toLowerCase()).toBe('#111b21');
    expect(CHAT_THEME_DARK.bg.toLowerCase()).toBe('#0b141a');
    expect(CHAT_THEME_DARK.header.toLowerCase()).toBe('#202c33');
    expect(CHAT_THEME_DARK.bubbleIn.toLowerCase()).toBe('#202c33');
    expect(CHAT_THEME_DARK.bubbleOut.toLowerCase()).toBe('#005c4b');
    expect(CHAT_THEME_DARK.composer.toLowerCase()).toBe('#202c33');
    expect(CHAT_THEME_DARK.input.toLowerCase()).toBe('#2a3942');
    expect(CHAT_THEME_DARK.text.toLowerCase()).toBe('#e9edef');
    expect(CHAT_THEME_DARK.textMuted.toLowerCase()).toBe('#8696a0');
    expect(CHAT_THEME_DARK.send.toLowerCase()).toBe('#00a884');
    const vars = chatThemeVars('dark');
    expect(vars['--chat-bg']).toBe(CHAT_THEME_DARK.bg);
    expect(vars['--chat-sidebar']).toBe(CHAT_THEME_DARK.sidebar);
    expect(vars.fontFamily).toMatch(/Segoe UI/);
  });
});
