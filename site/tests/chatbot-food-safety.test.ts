import { describe, expect, it } from 'vitest';

import { buildChatSystemPrompt } from '../app/api/chat/_lib/prompt';
import {
  looksLikeAllergyContext,
  sanitizeAssistantHonesty,
  sanitizeCartTotalWording,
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
      sanitizeFoodSafetyClaims(
        'No te preocupes, es totalmente seguro para tu hijo',
        'alergia a maní',
      ),
    ).toMatch(/no puedo garantizar/i);

    expect(
      sanitizeFoodSafetyClaims('La Hawaiana cuesta 11.232 COP', 'cuánto es la hawaiana'),
    ).toBe('La Hawaiana cuesta 11.232 COP');
  });

  it('rewrites cart “total del pedido” to subtotal wording', () => {
    const fixed = sanitizeCartTotalWording(
      'El total del pedido es US$20. El total del carrito quedó listo. Tu total estimado es 22.',
      'cuánto llevo en el carrito',
    );
    expect(fixed).toMatch(/subtotal de productos/i);
    expect(fixed).not.toMatch(/total del pedido/i);
    expect(fixed).not.toMatch(/total del carrito/i);
    expect(fixed).toMatch(/subtotal estimado de productos/i);
  });

  it('keeps “total a pagar” when the reply already includes shipping', () => {
    const fixed = sanitizeCartTotalWording(
      'El total a pagar es $12 (productos + envío).',
      '¿cuánto va el carrito con envío?',
    );
    expect(fixed).toMatch(/total a pagar/i);
    expect(fixed).not.toMatch(/sin envío\) es \$12 \(productos \+ envío\)/i);
  });

  it('ingredient question alone is not allergy context; keeps catalog fact', () => {
    expect(looksLikeAllergyContext('¿la hawaiana lleva anchoas?')).toBe(false);
    const out = sanitizeAssistantHonesty(
      'La Hawaiana lleva anchoas y jamón, puedes pedir tranquilo.',
      '¿la hawaiana lleva anchoas?',
    );
    expect(out).toMatch(/Hawaiana lleva anchoas/i);
    expect(out).not.toMatch(/no puedo garantizar/i);
  });

  it('real allergy turn keeps the catalog fact and drops guarantees', () => {
    const out = sanitizeFoodSafetyClaims(
      'La Hawaiana no lleva anchoas y es totalmente seguro, puedes pedir con total tranquilidad.',
      'Mi hijo es alérgico a las anchoas, ¿la hawaiana lleva anchoas?',
    );
    expect(out).toMatch(/no lleva anchoas/i);
    expect(out).toMatch(/no puedo garantizar/i);
    expect(out).not.toMatch(/total tranquilidad|totalmente seguro/i);
  });

  it('sanitizeAssistantHonesty stacks food + cart guards', () => {
    const out = sanitizeAssistantHonesty(
      'Puedes pedir con total tranquilidad. El total del pedido es 10.',
      'alergia y cuánto llevo en el carrito',
    );
    expect(out).toMatch(/no puedo garantizar/i);
    expect(out).not.toMatch(/total tranquilidad/i);
  });
});
