'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import { getBrowserSupabase } from '../../_lib/supabase-browser';
import { merchantAppAuthHref } from '../../_lib/public-site-config';
import { safePanelNext } from '../_lib/safe-panel-next';

const PREVIEW_REF = 'gsfxqzvmyzjjgpigrste';
const PROD_REF = 'qqhberaayhohxlbbhdyi';

function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

function isPreviewSupabaseHost(): boolean {
  const raw = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  if (!raw) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host.includes(PREVIEW_REF) && !host.includes(PROD_REF);
  } catch {
    return false;
  }
}

/**
 * Legitimate preview Auth entry for the panel:
 * - password grant against the SAME Supabase the Next process uses (preview)
 * - optional hash handoff (`#access_token=&refresh_token=`) from a mint script
 * Permissions stay on requireMerchantConversationAccess (owner/member JWT).
 */
export function PreviewLoginClient({
  searchParamsPromise,
}: {
  searchParamsPromise?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const router = useRouter();
  const previewOk = useMemo(() => isPreviewSupabaseHost(), []);
  const [nextPath, setNextPath] = useState(
    '/panel/asistente?comercioId=09fb6dd4-e72f-4be7-822a-0972cc4e01e9',
  );
  const [email, setEmail] = useState('qa-preview-manual-2026@elmenuxfa.test');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<string | null>('Preparando…');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve(searchParamsPromise ?? {}).then((sp) => {
      if (cancelled) return;
      const raw = sp as Record<string, string | string[] | undefined>;
      const next = safePanelNext(
        firstParam(raw.next) ||
          '/panel/asistente?comercioId=09fb6dd4-e72f-4be7-822a-0972cc4e01e9',
      );
      setNextPath(next);
    });
    return () => {
      cancelled = true;
    };
  }, [searchParamsPromise]);

  useEffect(() => {
    if (!previewOk) {
      window.location.replace(merchantAppAuthHref(nextPath));
      return;
    }

    let cancelled = false;
    (async () => {
      const sb = getBrowserSupabase();
      if (!sb) {
        setError('Supabase browser client no disponible.');
        setStatus(null);
        return;
      }

      // Hash handoff from mint script (tokens never go to production Auth).
      const hash = typeof window !== 'undefined' ? window.location.hash : '';
      if (hash && hash.includes('access_token')) {
        const params = new URLSearchParams(hash.replace(/^#/, ''));
        const access_token = (params.get('access_token') || '').trim();
        const refresh_token = (params.get('refresh_token') || '').trim();
        if (access_token && refresh_token) {
          setStatus('Aplicando sesión preview…');
          const { error: setErr } = await sb.auth.setSession({
            access_token,
            refresh_token,
          });
          if (cancelled) return;
          // Drop tokens from the address bar.
          window.history.replaceState(
            null,
            '',
            `${window.location.pathname}${window.location.search}`,
          );
          if (setErr) {
            setError(setErr.message || 'No se pudo aplicar la sesión.');
            setStatus(null);
            return;
          }
          setStatus('Sesión preview lista. Entrando al panel…');
          router.replace(nextPath);
          return;
        }
      }

      const { data } = await sb.auth.getSession();
      if (cancelled) return;
      if (data.session?.access_token) {
        setStatus('Ya hay sesión preview. Entrando al panel…');
        router.replace(nextPath);
        return;
      }
      setStatus(null);
    })();

    return () => {
      cancelled = true;
    };
  }, [previewOk, nextPath, router]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!previewOk || busy) return;
    setBusy(true);
    setError(null);
    setStatus('Iniciando sesión en Auth preview…');
    const sb = getBrowserSupabase();
    if (!sb) {
      setError('Supabase browser client no disponible.');
      setBusy(false);
      setStatus(null);
      return;
    }
    const { error: signErr } = await sb.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (signErr) {
      setError(signErr.message || 'Credenciales inválidas en preview.');
      setBusy(false);
      setStatus(null);
      return;
    }
    setStatus('Sesión preview OK. Entrando al panel…');
    router.replace(nextPath);
  }

  if (!previewOk) {
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-sm text-slate-300">
        Este login solo existe contra Supabase preview. Redirigiendo al Auth
        de producción…
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-[100dvh] max-w-md px-4 py-12 text-slate-100">
      <p className="text-xs uppercase tracking-wide text-emerald-400/90">
        Preview QA · Auth preview
      </p>
      <h1 className="mt-1 text-2xl font-semibold text-white">
        Entrar al panel (preview)
      </h1>
      <p className="mt-2 text-sm text-slate-400">
        Usa la cuenta QA de preview (mismo proyecto Supabase que este Next).
        No es el login de <code className="text-slate-300">app.elmenuxfa.com</code>.
        Los permisos del comercio se siguen validando en el API.
      </p>

      {status ? (
        <p className="mt-4 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-2 text-sm text-slate-300">
          {status}
        </p>
      ) : null}
      {error ? (
        <p className="mt-4 rounded-lg border border-rose-700/50 bg-rose-950/40 px-3 py-2 text-sm text-rose-100">
          {error}
        </p>
      ) : null}

      <form className="mt-6 space-y-4" onSubmit={onSubmit}>
        <label className="block text-sm">
          <span className="mb-1 block text-slate-300">Email preview</span>
          <input
            className="w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-slate-300">Password</span>
          <input
            className="w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
        >
          {busy ? 'Entrando…' : 'Entrar con Auth preview'}
        </button>
      </form>

      <p className="mt-4 text-xs text-slate-500">
        Destino: <code className="text-slate-400">{nextPath}</code>
      </p>
    </main>
  );
}
