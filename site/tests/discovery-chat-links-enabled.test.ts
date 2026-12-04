import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../app/api/chat/_lib/commerce-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../app/api/chat/_lib/commerce-auth')>();
  return {
    ...actual,
    isCommerceChatbotEnabled: vi.fn(),
    parseAllowedCommerceIds: actual.parseAllowedCommerceIds,
  };
});

import { isCommerceChatbotEnabled } from '../app/api/chat/_lib/commerce-auth';
import {
  buildServerDiscoveryChatUrlAsync,
  canOfferDiscoveryChatLinkServer,
} from '../app/api/asistente/_lib/chat-links';

const isEnabledMock = vi.mocked(isCommerceChatbotEnabled);
const TRUENO = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const SLUG = 'pizzas-el-trueno';

describe('buildServerDiscoveryChatUrlAsync chatbot_enabled', () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.CHATBOT_ALLOWED_COMMERCE_IDS;
    delete process.env.NEXT_PUBLIC_CHATBOT_PREVIEW;
  });

  it('returns null in production when chatbot_enabled is false', async () => {
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      NEXT_PUBLIC_CHATBOT_PREVIEW: '1',
      CHATBOT_ALLOWED_COMMERCE_IDS: TRUENO,
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
    } as NodeJS.ProcessEnv;
    process.env.NEXT_PUBLIC_SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
    isEnabledMock.mockResolvedValue(false);

    expect(canOfferDiscoveryChatLinkServer(SLUG, TRUENO, env)).toBe(true);

    const url = await buildServerDiscoveryChatUrlAsync(SLUG, TRUENO, env);
    expect(url).toBeNull();
  });

  it('returns chat url when chatbot_enabled is true', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
    isEnabledMock.mockResolvedValue(true);

    const url = await buildServerDiscoveryChatUrlAsync(SLUG, TRUENO, {
      ...process.env,
      NODE_ENV: 'test',
    });
    expect(url).toBe('/v/pizzas-el-trueno?chatbot=1');
  });
});
