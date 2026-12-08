import { describe, expect, it } from 'vitest';

import { createEmptyMemory } from '../app/api/wa-master/_lib/memory';
import {
  buildSpaPublicChatUrl,
  buildSpaWaWebInviteMessage,
  isSpaWaWebInviteEnabled,
  markSpaWaWebInviteSent,
  resolveSpaWaWebInviteChatUrl,
  shouldSendSpaWaWebInvite,
  spaWaWebInviteAlreadySent,
} from '../app/api/wa-master/_lib/spa-wa-web-invite';
import { resolveWaInvitePublicSiteUrl } from '../app/api/wa-master/_lib/qa-public-site-url';
import {
  normalizeWasenderSessionId,
  sanitizeWaSessionBindingWrite,
} from '../app/api/wa-master/_lib/wa-session-comercio-binding';
import {
  normalizeAssistantComponents,
  resolveAssistantServiceConfig,
  sanitizeAssistantConfigWrite,
} from '../app/api/chat/_lib/assistant-service-config';

describe('Spa WA → web invite', () => {
  it('keeps wa_web_invite off in Spa defaults and restaurant defaults', () => {
    const spaDefaults = normalizeAssistantComponents(null, 'spa');
    expect(spaDefaults).not.toContain('wa_web_invite');

    const restaurantDefaults = normalizeAssistantComponents(null, 'restaurant');
    expect(restaurantDefaults).not.toContain('wa_web_invite');
  });

  it('accepts wa_web_invite only when the owner enables it on Spa', () => {
    const write = sanitizeAssistantConfigWrite({
      template: 'spa',
      instructions: 'Tono calmado.',
      welcomeMessage: 'Bienvenido a nuestro spa.',
      components: [
        'business_info',
        'catalog',
        'wa_web_invite',
      ],
    });
    expect(write.ok).toBe(true);
    if (!write.ok) return;
    expect(write.row.assistant_enabled_components).toContain('wa_web_invite');

    const resolved = resolveAssistantServiceConfig(write.row);
    expect(isSpaWaWebInviteEnabled(resolved)).toBe(true);
  });

  it('builds public /v/{slug}/chat on an explicit origin only', () => {
    const url = buildSpaPublicChatUrl(
      'qa-chatbot-2026-trueno',
      'https://preview.example.test',
    );
    expect(url).toBe(
      'https://preview.example.test/v/qa-chatbot-2026-trueno/chat',
    );
    expect(url).not.toMatch(/trycloudflare|loca\.lt|serveo/i);
  });

  it('QA SITE_URL: fail closed when missing or prod host', () => {
    const missing = resolveWaInvitePublicSiteUrl({
      VITEST: 'true',
      QA_ISOLATION_MODE: '1',
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toBe('missing_site_url');

    const prodForbidden = resolveWaInvitePublicSiteUrl({
      VITEST: 'true',
      SITE_URL: 'https://elmenuxfa.com',
    });
    expect(prodForbidden.ok).toBe(false);
    if (!prodForbidden.ok) {
      expect(prodForbidden.reason).toBe('prod_host_forbidden_in_qa');
    }

    const previewOk = resolveWaInvitePublicSiteUrl({
      VITEST: 'true',
      SITE_URL: 'https://preview.example.test',
    });
    expect(previewOk.ok).toBe(true);
    if (previewOk.ok) {
      expect(previewOk.origin).toBe('https://preview.example.test');
    }
  });

  it('resolveSpaWaWebInviteChatUrl uses SITE_URL chain and fails closed in QA', () => {
    const bad = resolveSpaWaWebInviteChatUrl('qa-chatbot-2026-trueno', {
      VITEST: 'true',
    });
    expect(bad.ok).toBe(false);

    const good = resolveSpaWaWebInviteChatUrl('qa-chatbot-2026-trueno', {
      VITEST: 'true',
      NEXT_PUBLIC_SITE_URL: 'https://preview.example.test/',
    });
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.chatUrl).toBe(
        'https://preview.example.test/v/qa-chatbot-2026-trueno/chat',
      );
    }
  });

  it('composes welcome + web invite without confirming bookings', () => {
    const text = buildSpaWaWebInviteMessage({
      businessName: 'Piedra Luna Calm',
      welcomeMessage: 'Bienvenido a nuestro spa. ¿Qué ritual te gustaría conocer?',
      chatUrl: 'https://preview.example.test/v/qa-chatbot-2026-trueno/chat',
    });
    expect(text).toContain('Bienvenido a nuestro spa');
    expect(text).toContain(
      'https://preview.example.test/v/qa-chatbot-2026-trueno/chat',
    );
    expect(text.toLowerCase()).toMatch(/no confirma agenda/);
    expect(text.toLowerCase()).not.toMatch(
      /cita confirmada|quedó agendada|te recordamos/,
    );
  });

  it('validates Wasender session binding writes (1:1)', () => {
    expect(normalizeWasenderSessionId('')).toBeNull();
    expect(normalizeWasenderSessionId('unknown')).toBeNull();
    expect(normalizeWasenderSessionId('ELMENUXFA1-SIM-SPA')).toBe(
      'ELMENUXFA1-SIM-SPA',
    );

    const ok = sanitizeWaSessionBindingWrite({
      wasenderSessionId: ' ELMENUXFA1-SIM-SPA ',
      receptorDigits: '584140821633',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.wasenderSessionId).toBe('ELMENUXFA1-SIM-SPA');
      expect(ok.receptorDigits).toBe('584140821633');
    }

    const bad = sanitizeWaSessionBindingWrite({ wasenderSessionId: '' });
    expect(bad.ok).toBe(false);
  });

  it('sends once per commerce when already marked in memory', () => {
    const memory = createEmptyMemory('584140821633', Date.now(), 86_400_000);
    const target = {
      comercioId: '09fb6dd4-e72f-4be7-822a-0972cc4e01e9',
      slug: 'qa-chatbot-2026-trueno',
      nombre: 'Piedra Luna Calm',
      config: resolveAssistantServiceConfig({
        assistant_operation_template: 'spa',
        assistant_welcome_message: 'Hola spa',
        assistant_enabled_components: ['catalog', 'wa_web_invite'],
      }),
    };
    expect(shouldSendSpaWaWebInvite({ memory, target })).toBe(true);

    const after = markSpaWaWebInviteSent(memory, target.comercioId, Date.now());
    expect(spaWaWebInviteAlreadySent(after.summary, target.comercioId)).toBe(
      true,
    );
    expect(shouldSendSpaWaWebInvite({ memory: after, target })).toBe(false);
  });

  it('does not send mid-thread after an assistant turn already happened', () => {
    const memory = createEmptyMemory('584140821633', Date.now(), 86_400_000);
    memory.turns.push({
      role: 'assistant',
      text: 'Hola desde Master',
      atMs: Date.now(),
    });
    const target = {
      comercioId: '09fb6dd4-e72f-4be7-822a-0972cc4e01e9',
      slug: 'qa-chatbot-2026-trueno',
      nombre: 'Piedra Luna Calm',
      config: resolveAssistantServiceConfig({
        assistant_operation_template: 'spa',
        assistant_welcome_message: 'Hola spa',
        assistant_enabled_components: ['catalog', 'wa_web_invite'],
      }),
    };
    expect(shouldSendSpaWaWebInvite({ memory, target })).toBe(false);
  });

  it('does not fire for restaurant template even if component sneaks in', () => {
    const memory = createEmptyMemory('584140821633', Date.now(), 86_400_000);
    const target = {
      comercioId: 'shop-1',
      slug: 'pizzas-el-trueno',
      nombre: 'Trueno',
      config: resolveAssistantServiceConfig({
        assistant_operation_template: 'restaurant',
        assistant_enabled_components: ['wa_web_invite', 'catalog'],
      }),
    };
    expect(isSpaWaWebInviteEnabled(target.config)).toBe(false);
    expect(shouldSendSpaWaWebInvite({ memory, target })).toBe(false);
  });
});
