import { describe, expect, it } from 'vitest';

import {
  isUnusableTranscript,
  sanitizeBrowserTranscript,
} from '../app/v/[id]/_components/chat/chat-voice-transcript';

describe('chat-voice-transcript', () => {
  it('rejects empty / inaudible / punctuation-only browser STT', () => {
    expect(isUnusableTranscript('')).toBe(true);
    expect(isUnusableTranscript('   ')).toBe(true);
    expect(isUnusableTranscript('[inaudible]')).toBe(true);
    expect(isUnusableTranscript('[inaudible].')).toBe(true);
    expect(isUnusableTranscript('inaudible')).toBe(true);
    expect(isUnusableTranscript('…')).toBe(true);
    expect(isUnusableTranscript('---')).toBe(true);
  });

  it('keeps real speech text', () => {
    expect(isUnusableTranscript('cambia el precio del agua')).toBe(false);
    expect(isUnusableTranscript('hola')).toBe(false);
    expect(sanitizeBrowserTranscript('[inaudible]')).toBeUndefined();
    expect(sanitizeBrowserTranscript('ver menú')).toBe('ver menú');
  });
});
