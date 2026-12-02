/**
 * Chat UI theme — WhatsApp Desktop messaging colors (bubbles, composer,
 * sidebar, link cyan) without copying WhatsApp branding assets.
 *
 * Dark tokens match WhatsApp Desktop dark (bluish charcoal, not pure black).
 */

export type ChatThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'elmenuxfa:chat-theme-v1';

/** WhatsApp Desktop / Windows stack. */
export const CHAT_FONT_STACK =
  'Segoe UI, "Helvetica Neue", Helvetica, Arial, sans-serif';

export const CHAT_THEME_LIGHT = {
  /** Left chat-list / inbox pane */
  sidebar: '#FFFFFF',
  bg: '#EFEAE2',
  header: '#FFFFFF',
  headerBorder: '#E9EDEF',
  bubbleIn: '#FFFFFF',
  bubbleOut: '#D9FDD3',
  text: '#111B21',
  textMuted: '#667781',
  /** WhatsApp light link blue */
  link: '#027EB5',
  composer: '#F0F2F5',
  input: '#FFFFFF',
  send: '#00A884',
  sendFg: '#FFFFFF',
  system: 'rgba(255,255,255,0.88)',
  card: '#FFFFFF',
  cardBorder: '#E9EDEF',
  pattern: 'rgba(0,0,0,0.03)',
} as const;

/** WhatsApp Desktop dark — exact reference palette. */
export const CHAT_THEME_DARK = {
  /** Left chat-list / inbox pane */
  sidebar: '#111B21',
  /** Chat pane wallpaper base (bluish, not pure black) */
  bg: '#0B141A',
  /** Headers, top bars, composer chrome */
  header: '#202C33',
  headerBorder: '#2A3942',
  bubbleIn: '#202C33',
  bubbleOut: '#005C4B',
  text: '#E9EDEF',
  textMuted: '#8696A0',
  /** WhatsApp dark link cyan */
  link: '#53BDEB',
  composer: '#202C33',
  /** Search fields, secondary surfaces */
  input: '#2A3942',
  /** Buttons / presence / send */
  send: '#00A884',
  sendFg: '#FFFFFF',
  system: 'rgba(24, 34, 41, 0.95)',
  card: '#2A3942',
  cardBorder: '#2A3942',
  pattern: 'rgba(255,255,255,0.04)',
} as const;

export function resolvePreferredChatTheme(
  stored: string | null | undefined,
  prefersDark?: boolean,
): ChatThemeMode {
  if (stored === 'light' || stored === 'dark') return stored;
  if (typeof prefersDark === 'boolean') return prefersDark ? 'dark' : 'light';
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
  return 'light';
}

export function loadStoredChatTheme(): ChatThemeMode | null {
  if (typeof window === 'undefined') return null;
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

export function saveChatTheme(mode: ChatThemeMode) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    /* ignore */
  }
}

export function chatThemeVars(mode: ChatThemeMode): Record<string, string> {
  const t = mode === 'dark' ? CHAT_THEME_DARK : CHAT_THEME_LIGHT;
  return {
    '--chat-sidebar': t.sidebar,
    '--chat-bg': t.bg,
    '--chat-header': t.header,
    '--chat-header-border': t.headerBorder,
    '--chat-bubble-in': t.bubbleIn,
    '--chat-bubble-out': t.bubbleOut,
    '--chat-text': t.text,
    '--chat-text-muted': t.textMuted,
    '--chat-link': t.link,
    '--chat-composer': t.composer,
    '--chat-input': t.input,
    '--chat-send': t.send,
    '--chat-send-fg': t.sendFg,
    '--chat-system': t.system,
    '--chat-card': t.card,
    '--chat-card-border': t.cardBorder,
    '--chat-pattern': t.pattern,
    '--chat-font': CHAT_FONT_STACK,
    // Applied when the vars object is spread into a React `style` prop.
    fontFamily: CHAT_FONT_STACK,
  };
}
