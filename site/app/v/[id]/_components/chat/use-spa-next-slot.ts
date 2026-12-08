'use client';

import { useEffect, useState } from 'react';

import { formatSpaDateTime } from '../../../../api/chat/_lib/spa-appointments';

export type SpaNextSlotUiState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'ok';
      label: string;
      disclaimer: string;
      pendingOverlap: boolean;
    }
  | { status: 'none'; disclaimer: string }
  | { status: 'error'; message: string };

type CacheEntry = {
  at: number;
  state: SpaNextSlotUiState;
};

const CACHE = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60_000;

function cacheKey(comercioId: string, productId: string) {
  return `${comercioId}::${productId}`;
}

export function useSpaNextSlot(opts: {
  enabled: boolean;
  comercioId: string | null | undefined;
  productId: string | null | undefined;
}): SpaNextSlotUiState {
  const enabled = Boolean(opts.enabled && opts.comercioId && opts.productId);
  const comercioId = opts.comercioId || '';
  const productId = opts.productId || '';
  const [state, setState] = useState<SpaNextSlotUiState>(() => {
    if (!enabled) return { status: 'idle' };
    const hit = CACHE.get(cacheKey(comercioId, productId));
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.state;
    return { status: 'loading' };
  });

  useEffect(() => {
    if (!enabled) {
      setState({ status: 'idle' });
      return;
    }
    const key = cacheKey(comercioId, productId);
    const hit = CACHE.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      setState(hit.state);
      return;
    }

    let cancelled = false;
    setState({ status: 'loading' });
    const ctrl = new AbortController();

    void (async () => {
      try {
        const res = await fetch(
          `/api/chat/${encodeURIComponent(comercioId)}/availability?productId=${encodeURIComponent(productId)}`,
          { signal: ctrl.signal },
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          state?: string;
          nextStartAt?: string | null;
          pendingOverlap?: boolean;
          disclaimer?: string;
          error?: string;
        } | null;
        if (cancelled) return;
        if (!res.ok || !data?.ok) {
          const next: SpaNextSlotUiState = {
            status: 'error',
            message:
              data?.error === 'rate_limited'
                ? 'Demasiadas consultas. Prueba en un momento.'
                : 'No pudimos consultar horarios ahora.',
          };
          CACHE.set(key, { at: Date.now(), state: next });
          setState(next);
          return;
        }
        if (data.state === 'ok' && data.nextStartAt) {
          const next: SpaNextSlotUiState = {
            status: 'ok',
            label: `Próximo horario: ${formatSpaDateTime(data.nextStartAt)}`,
            disclaimer:
              data.disclaimer ||
              'Horario disponible para solicitar; sujeto a confirmación.',
            pendingOverlap: Boolean(data.pendingOverlap),
          };
          CACHE.set(key, { at: Date.now(), state: next });
          setState(next);
          return;
        }
        const next: SpaNextSlotUiState = {
          status: 'none',
          disclaimer:
            data.disclaimer ||
            'Horario disponible para solicitar; sujeto a confirmación.',
        };
        CACHE.set(key, { at: Date.now(), state: next });
        setState(next);
      } catch {
        if (cancelled) return;
        const next: SpaNextSlotUiState = {
          status: 'error',
          message: 'No pudimos consultar horarios ahora.',
        };
        CACHE.set(key, { at: Date.now(), state: next });
        setState(next);
      }
    })();

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [enabled, comercioId, productId]);

  return state;
}
