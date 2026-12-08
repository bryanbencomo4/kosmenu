import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

describe('WhatsApp-like voice notes + jump-to-latest', () => {
  it('renders a custom voice player instead of native audio controls', () => {
    const voice = read('app/v/[id]/_components/chat/ChatVoiceNote.tsx');
    expect(voice).toMatch(/data-chat-voice="1"/);
    expect(voice).toMatch(/data-chat-voice-wave/);
    expect(voice).toMatch(/data-chat-voice-play/);
    expect(voice).toMatch(/data-chat-voice-avatar/);
    expect(voice).toMatch(/data-chat-voice-avatar-spa-mark/);
    expect(voice).toMatch(/data-chat-voice-speed/);
    expect(voice).toMatch(/data-chat-voice-side/);
    expect(voice).toMatch(/playbackRate/);
    expect(voice).toMatch(/1\.5/);
    expect(voice).toMatch(/1x/);
    // Speed control replaces the avatar slot while playing (WhatsApp).
    expect(voice).toMatch(/showSpeed \? speedChip : avatar/);
    expect(voice).toMatch(/interrupted/);
    expect(voice).toMatch(/data-chat-voice-cancel/);
    expect(voice).toMatch(/data-chat-voice-meta-row/);
    expect(voice).toMatch(/formatVoiceTranscriptQuote/);
    expect(voice).toMatch(/CHAT_VOICE_TRANSCRIPT_CLASS/);
    expect(voice).not.toMatch(/controls/);

    const bubble = read('app/v/[id]/_components/chat/ChatMessageBubble.tsx');
    expect(bubble).toMatch(/ChatVoiceNote/);
    expect(bubble).toMatch(/servicesMode=\{servicesMode\}/);
    expect(bubble).toMatch(/data-chat-voice-transcript/);
    expect(bubble).toMatch(/formatVoiceTranscriptQuote/);
    expect(bubble).toMatch(/ChatBubbleInteractionShell/);
    expect(bubble).not.toMatch(/<audio[\s\S]*controls/);
    expect(bubble).not.toMatch(/italic text-\[var\(--chat-text-muted\)\]/);

    const shell = read('app/v/[id]/_components/chat/ChatBubbleInteractionShell.tsx');
    expect(shell).toMatch(/data-chat-react-button/);
    expect(shell).toMatch(/data-chat-reply-button/);
    expect(shell).toMatch(/data-chat-hover-actions/);
    expect(shell).toMatch(/data-chat-bubble-cluster/);
    expect(shell).toMatch(/Smile/);
    expect(shell).toMatch(/ChatReactionPicker/);
    expect(shell).toMatch(/group\/msg/);
    expect(shell).toMatch(/data-chat-msg-row/);
    expect(shell).toMatch(/data-chat-bubble-cluster="1"/);
    expect(shell).toMatch(/data-chat-hover-actions="1"/);
    expect(shell).toMatch(/translate\(-100%/);

    const picker = read('app/v/[id]/_components/chat/ChatReactionPicker.tsx');
    expect(picker).toMatch(/data-chat-reaction-more/);
    expect(picker).toMatch(/👍/);
    expect(picker).toMatch(/🙏/);

    for (const view of [
      'app/asistente/DiscoveryAssistantView.tsx',
      'app/asistente-negocio/BusinessAssistantView.tsx',
      'app/admin/wa-control/WaControlClient.tsx',
    ]) {
      const src = read(view);
      expect(src).toMatch(/ChatVoiceNote/);
      expect(src).not.toMatch(/<audio[\s\S]*controls/);
    }

    expect(read('app/asistente/DiscoveryAssistantView.tsx')).toMatch(
      /ChatBubbleInteractionShell/,
    );
    expect(read('app/asistente-negocio/BusinessAssistantView.tsx')).toMatch(
      /ChatBubbleInteractionShell/,
    );
    expect(read('app/admin/wa-control/WaControlClient.tsx')).toMatch(
      /ChatReactionPicker/,
    );
  });

  it('shows a floating jump-to-latest control when scrolled up', () => {
    const list = read('app/v/[id]/_components/chat/ChatMessageList.tsx');
    expect(list).toMatch(/ChatJumpToLatest/);
    expect(list).toMatch(/showJumpLatest/);
    expect(list).toMatch(/scrollToEnd\('smooth'\)/);
    const parts = read('app/v/[id]/_components/chat/chat-bubble-parts.tsx');
    expect(parts).toMatch(/data-chat-jump-latest="1"/);
    expect(parts).toMatch(/ChevronDown/);
    for (const view of [
      'app/asistente/DiscoveryAssistantView.tsx',
      'app/asistente-negocio/BusinessAssistantView.tsx',
    ]) {
      expect(read(view)).toMatch(/<ChatJumpToLatest/);
    }
  });
});
