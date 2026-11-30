/**
 * Chat UI theme — closely matches WhatsApp light/dark messaging colors
 * (bubbles, composer, link blue) without copying WhatsApp branding assets.
 */

export type ChatThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'elmenuxfa:chat-theme-v1';

export const CHAT_THEME_LIGHT = {
  bg: '#EFEAE2',
  header: '#FFFFFF',
  headerBorder: 'rgba(0,0,0,0.08)',
  bubbleIn: '#FFFFFF',
  bubbleOut: '#D9FDD3',
  text: '#111B21',
  textMuted: '#667781',
  /** WhatsApp light link blue */
  link: '#027EB5',
  composer: '#F0F2F5',
  input: '#FFFFFF',
  send: '#1DAB61',
  sendFg: '#FFFFFF',
  system: 'rgba(255,255,255,0.88)',
  card: '#FFFFFF',
  cardBorder: 'rgba(0,0,0,0.08)',
  pattern: 'rgba(0,0,0,0.03)',
} as const;

export const CHAT_THEME_DARK = {
  bg: '#0B0B0B',
  header: '#161717',
  headerBorder: 'rgba(255,255,255,0.08)',
  bubbleIn: '#242626',
  /** Modern Meta WhatsApp dark outgoing green */
  bubbleOut: '#144D37',
  text: '#F7F8FA',
  textMuted: '#8E9396',
  /** WhatsApp dark link cyan */
  link: '#53BDEB',
  composer: '#161717',
  input: '#242626',
  /** Modern Meta WhatsApp vibrant green + dark icon */
  send: '#21C063',
  sendFg: '#0B141A',
  system: 'rgba(24,25,25,0.92)',
  card: '#1C1E1E',
  cardBorder: 'rgba(255,255,255,0.08)',
  pattern: 'rgba(255,255,255,0.03)',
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
  };
}
