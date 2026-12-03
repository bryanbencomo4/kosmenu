import { describe, expect, it } from 'vitest';

import { buildChatSystemPrompt } from '../app/api/chat/_lib/prompt';
import {
  looksLikeAllergyContext,
  sanitizeFoodSafetyClaims,
} from '../app/api/chat/_lib/food-safety';

describe('chat food-safety guardrails', () => {
  it('prompt forbids unverified allergy guarantees', () => {
    const p = buildChatSystemPrompt({ businessName: 'Trueno', currency: 'COP' });
    expect(p).toMatch(/contaminaci[oó]n cruzada/i);
    expect(p).toMatch(/NUNCA garantices/i);
    expect(p).toMatch(/subtotal de productos/i);
    expect(p).toMatch(/No pidas nombre ni WhatsApp al inicio/i);
  });

  it('detects allergy context and rewrites unsafe guarantees', () => {
    expect(looksLikeAllergyContext('mi hijo es alérgico a las anchoas')).toBe(true);
    const unsafe =
      'Las pizzas se preparan por separado, puedes pedir con total tranquilidad.';
    const fixed = sanitizeFoodSafetyClaims(unsafe, 'alergia a anchoas');
    expect(fixed).toMatch(/no puedo garantizar/i);
    expect(fixed).not.toMatch(/total tranquilidad/i);

    expect(
      sanitizeFoodSafetyClaims('La Hawaiana cuesta 11.232 COP', 'cuánto es la hawaiana'),
    ).toBe('La Hawaiana cuesta 11.232 COP');
  });
});
