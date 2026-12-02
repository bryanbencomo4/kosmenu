import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMemoryWaHandoffStore } from '../app/api/_lib/wa-handoff';
import { issueMasterHandoff } from '../app/api/wa-master/_lib/handoff';
import type { WaMasterConfig } from '../app/api/wa-master/_lib/config';

vi.mock('../app/api/chat/_lib/commerce-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../app/api/chat/_lib/commerce-auth')>();
  return {
    ...actual,
    isCommerceChatbotEnabled: vi.fn(),
  };
});

import { isCommerceChatbotEnabled } from '../app/api/chat/_lib/commerce-auth';

const isEnabledMock = vi.mocked(isCommerceChatbotEnabled);

function cfg(): WaMasterConfig {
  return {
    enabled: true,
    receptionistMode: true,
    consumerAssistantUrl: 'https://elmenuxfa.com/asistente',
    businessAssistantUrl: 'https://app.elmenuxfa.com/asistente',
    publicSiteUrl: 'https://elmenuxfa.com',
  } as WaMasterConfig;
}

const payload = {
  profile: 'commerce' as const,
  source: 'wa_platform' as const,
  slug: 'salsamentaria-pork-belly',
  comercioId: '11111111-1111-4111-8111-111111111111',
};

describe('issueMasterHandoff chatbot_enabled gate', () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  it('omits chatbot=1 when DB says chatbot_enabled=false', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
    isEnabledMock.mockResolvedValue(false);

    const store = createMemoryWaHandoffStore();
    const issued = await issueMasterHandoff({
      store,
      config: cfg(),
      destination: 'commerce_chatbot',
      fromDigits: '584140821633',
      openChatbot: true,
      payload,
    });

    expect(issued).toBeTruthy();
    expect(issued!.openChatbot).toBe(false);
    expect(issued!.url).toContain('/v/salsamentaria-pork-belly?h=');
    expect(issued!.url).not.toContain('chatbot=1');
  });

  it('keeps chatbot=1 when DB says chatbot_enabled=true', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
    isEnabledMock.mockResolvedValue(true);

    const store = createMemoryWaHandoffStore();
    const issued = await issueMasterHandoff({
      store,
      config: cfg(),
      destination: 'commerce_chatbot',
      fromDigits: '584140821633',
      openChatbot: true,
      payload,
    });

    expect(issued).toBeTruthy();
    expect(issued!.openChatbot).toBe(true);
    expect(issued!.url).toContain('chatbot=1');
  });

  it('honors openChatbot=false without hitting DB', async () => {
    const store = createMemoryWaHandoffStore();
    const issued = await issueMasterHandoff({
      store,
      config: cfg(),
      destination: 'commerce_chatbot',
      fromDigits: '584140821633',
      openChatbot: false,
      payload,
    });

    expect(issued!.openChatbot).toBe(false);
    expect(issued!.url).not.toContain('chatbot=1');
    expect(isEnabledMock).not.toHaveBeenCalled();
  });
});
