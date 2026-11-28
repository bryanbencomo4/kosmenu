import type { BusinessToolResult } from './tools';
import {
  createH2CatalogFixture,
  runH2CatalogTurn,
  type H2CatalogStore,
} from './h2-catalog-dry-run';

/** Deterministic replies for Vitest without Supabase/Google (H2 dry-run). */
export function simulateBusinessAssistant(input: {
  authenticated: boolean;
  text?: string;
  store?: H2CatalogStore;
  userId?: string;
  role?: string;
  confirmToken?: string;
}): BusinessToolResult & { authenticated: boolean; needsAuth?: boolean; applied?: boolean } {
  if (!input.authenticated) {
    return {
      authenticated: false,
      needsAuth: true,
      text:
        'Soy el asistente de elmenuxfa.com para administrar tu negocio. Inicia sesión para continuar de forma segura.',
    };
  }
  const store = input.store || createH2CatalogFixture();
  const r = runH2CatalogTurn({
    store,
    userId: input.userId || 'sim-user',
    role: input.role || 'owner',
    text: input.text || '',
    confirmToken: input.confirmToken,
  });
  return {
    authenticated: true,
    text: r.text,
    applied: r.applied,
    auditId: r.auditId,
    ...(r.proposal
      ? {
          proposal: {
            ...r.proposal,
            panelUrl: 'https://app.elmenuxfa.com/',
          },
        }
      : {}),
  };
}
