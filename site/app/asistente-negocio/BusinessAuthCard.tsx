'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { getBrowserSupabase } from '../_lib/supabase-browser';
import { appSiteUrl, privacyPagePath, termsPagePath } from '../_lib/public-site-config';
import {
  OnboardingCard,
  OnboardingField,
  OnboardingLinkButton,
  OnboardingNotice,
  OnboardingPrimaryButton,
} from './onboarding/onboarding-ui';
import { translateAuthError } from './onboarding/auth-errors';

type Mode = 'register' | 'login' | 'confirm';

type BusinessAuthCardProps = {
  onAuthed: (accessToken: string) => void;
  initialMode?: 'login' | 'register' | null;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESEND_COOLDOWN_S = 60;

function isEmbedded(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top && new URLSearchParams(window.location.search).get('embed') === '1';
  } catch {
    return true;
  }
}

/**
 * Create the account or sign in without leaving the chat (same Supabase auth as the app).
 * The password only lives in this component's memory and is never written into the thread.
 */
export function BusinessAuthCard({ onAuthed, initialMode }: BusinessAuthCardProps) {
  const [mode, setMode] = useState<Mode>(initialMode === 'login' ? 'login' : 'register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const doneRef = useRef(false);

  useEffect(() => {
    if (initialMode === 'login' || initialMode === 'register') setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const finish = useCallback(
    (token: string) => {
      if (doneRef.current) return;
      doneRef.current = true;
      setPassword('');
      onAuthed(token);
    },
    [onAuthed],
  );

  // Return from Google OAuth (hash/query tokens) → continue in this chat.
  useEffect(() => {
    const sb = getBrowserSupabase();
    if (!sb) return;
    let cancelled = false;
    void sb.auth.getSession().then(({ data }) => {
      const token = data.session?.access_token;
      if (!cancelled && token) finish(token);
    });
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session?.access_token) finish(session.access_token);
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [finish]);

  const signIn = useCallback(
    async (opts?: { silent?: boolean }) => {
      const sb = getBrowserSupabase();
      if (!sb) {
        if (!opts?.silent) setError('No pude conectar ahora 😅 Recarga la página e intenta de nuevo.');
        return false;
      }
      const { data, error: err } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (data.session?.access_token) {
        finish(data.session.access_token);
        return true;
      }
      if (!opts?.silent) setError(translateAuthError(err?.message, err?.code));
      return false;
    },
    [email, finish, password],
  );

  // Coming back from the inbox after tapping "Confirmar": continue on our own.
  useEffect(() => {
    if (mode !== 'confirm') return;
    const onBack = () => {
      if (document.visibilityState === 'visible' && !doneRef.current) void signIn({ silent: true });
    };
    window.addEventListener('focus', onBack);
    document.addEventListener('visibilitychange', onBack);
    return () => {
      window.removeEventListener('focus', onBack);
      document.removeEventListener('visibilitychange', onBack);
    };
  }, [mode, signIn]);

  const validate = (): string | null => {
    if (!EMAIL_RE.test(email.trim())) return 'Escribe un correo válido, ej. tunegocio@gmail.com';
    if (password.length < 6) return 'La contraseña debe tener al menos 6 caracteres.';
    if (mode === 'register' && !accepted) return 'Acepta los términos y la privacidad para crear tu cuenta.';
    return null;
  };

  const emailRedirectTo = () =>
    typeof window !== 'undefined' ? `${window.location.origin}/asistente-negocio` : appSiteUrl;

  /** Same Google OAuth as app.elmenuxfa.com AuthScreen. */
  const signInWithGoogle = async () => {
    if (busy || googleBusy) return;
    setError(null);
    setInfo(null);
    if (mode === 'register' && !accepted) {
      setError('Acepta los términos y la privacidad para crear tu cuenta.');
      return;
    }
    const sb = getBrowserSupabase();
    if (!sb) {
      setError('No pude conectar ahora 😅 Recarga la página e intenta de nuevo.');
      return;
    }
    setGoogleBusy(true);
    try {
      // Embedded in Flutter: land on the app shell so one session covers both.
      // Google blocks OAuth pages inside iframes, so we break out to the top window.
      // Standalone Next: stay on the business assistant.
      const embedded = isEmbedded();
      const redirectTo = embedded
        ? `${appSiteUrl.replace(/\/$/, '')}/asistente`
        : typeof window !== 'undefined'
          ? `${window.location.origin}/asistente-negocio`
          : `${appSiteUrl.replace(/\/$/, '')}/asistente`;
      const { data, error: err } = await sb.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          skipBrowserRedirect: embedded,
        },
      });
      if (err) {
        setError(translateAuthError(err.message, err.code));
        return;
      }
      if (embedded) {
        const url = data?.url;
        if (!url) {
          setError('No pude abrir Google 😅 Intenta de nuevo.');
          return;
        }
        try {
          if (window.top && window.top !== window.self) {
            window.top.location.href = url;
          } else {
            window.location.href = url;
          }
        } catch {
          window.location.href = url;
        }
      }
    } catch {
      setError('No pude abrir Google 😅 Intenta de nuevo.');
    } finally {
      setGoogleBusy(false);
    }
  };

  const submit = async () => {
    if (busy) return;
    setError(null);
    setInfo(null);
    const invalid = validate();
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        await signIn();
        return;
      }
      const sb = getBrowserSupabase();
      if (!sb) {
        setError('No pude conectar ahora 😅 Recarga la página e intenta de nuevo.');
        return;
      }
      const { data, error: err } = await sb.auth.signUp({
        email: email.trim(),
        password,
        options: { emailRedirectTo: emailRedirectTo() },
      });
      if (err) {
        setError(translateAuthError(err.message, err.code));
        return;
      }
      if (data.session?.access_token) {
        finish(data.session.access_token);
        return;
      }
      // Supabase answers an already-registered email with a user that has no identities.
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setMode('login');
        setInfo('Ese correo ya tiene cuenta 🙌 Escribe tu contraseña para entrar.');
        return;
      }
      setMode('confirm');
      setCooldown(RESEND_COOLDOWN_S);
    } catch {
      setError('Se me fue la red un segundo 😅 Intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const confirmed = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const ok = await signIn({ silent: true });
      if (!ok) setError('Aún no veo la confirmación 🧐 Abre el correo de elmenuxfa.com, toca “Confirmar” y vuelve aquí.');
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (busy || cooldown > 0) return;
    const sb = getBrowserSupabase();
    if (!sb) return;
    setError(null);
    setBusy(true);
    try {
      const { error: err } = await sb.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: emailRedirectTo() },
      });
      if (err) setError(translateAuthError(err.message, err.code));
      else setInfo('Listo, te lo envié de nuevo 📩 Revisa también Spam o Promociones.');
      setCooldown(RESEND_COOLDOWN_S);
    } finally {
      setBusy(false);
    }
  };

  const forgot = async () => {
    setError(null);
    if (!EMAIL_RE.test(email.trim())) {
      setError('Escribe tu correo arriba y te mando el enlace para cambiar la contraseña.');
      return;
    }
    const sb = getBrowserSupabase();
    if (!sb) return;
    setBusy(true);
    try {
      const { error: err } = await sb.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${appSiteUrl.replace(/\/$/, '')}/auth/recovery?flow=password-recovery`,
      });
      if (err) setError(translateAuthError(err.message, err.code));
      else setInfo(`Te envié un enlace a ${email.trim()} para crear una contraseña nueva 📩`);
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'confirm') {
    return (
      <OnboardingCard
        step={1}
        icon="📩"
        title="Confirma tu correo"
        subtitle={`Te envié un correo a ${email.trim()}. Ábrelo, toca “Confirmar” y vuelve a este chat.`}
        dataAttr="business-auth-card"
      >
        {error ? <OnboardingNotice tone="error">{error}</OnboardingNotice> : null}
        {info ? <OnboardingNotice tone="ok">{info}</OnboardingNotice> : null}
        <OnboardingPrimaryButton busy={busy} onClick={() => void confirmed()} data-testid="business-auth-confirmed">
          Ya confirmé, continuar
        </OnboardingPrimaryButton>
        <div className="-mx-3 -mb-3 mt-3">
          <OnboardingLinkButton disabled={busy || cooldown > 0} onClick={() => void resend()}>
            {cooldown > 0 ? `Reenviar correo (${cooldown}s)` : 'Reenviar correo'}
          </OnboardingLinkButton>
          <OnboardingLinkButton
            disabled={busy}
            onClick={() => {
              setMode('register');
              setError(null);
              setInfo(null);
            }}
          >
            Usar otro correo
          </OnboardingLinkButton>
        </div>
      </OnboardingCard>
    );
  }

  return (
    <OnboardingCard
      step={1}
      icon={mode === 'register' ? '✨' : '🔐'}
      title={mode === 'register' ? 'Crea tu cuenta gratis' : 'Entra a tu cuenta'}
      subtitle={mode === 'register' ? 'Solo tu correo y una contraseña. Sigues aquí en el chat.' : 'La misma cuenta de app.elmenuxfa.com'}
      dataAttr="business-auth-card"
    >
      <div className="mb-3 grid grid-cols-2 rounded-full border border-[var(--chat-card-border)] p-1" role="tablist">
        {(['register', 'login'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => {
              setMode(m);
              setError(null);
              setInfo(null);
            }}
            className={`min-h-[34px] rounded-full text-[13.5px] font-medium transition ${
              mode === m ? 'bg-[color-mix(in_srgb,var(--chat-send)_18%,transparent)] font-semibold text-[var(--chat-text)]' : 'text-[var(--chat-text-muted)]'
            }`}
          >
            {m === 'register' ? 'Crear cuenta' : 'Ya tengo cuenta'}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        {error ? <OnboardingNotice tone="error">{error}</OnboardingNotice> : null}
        {info ? <OnboardingNotice tone="ok">{info}</OnboardingNotice> : null}
        <OnboardingField
          label="Correo"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          placeholder="tunegocio@gmail.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          data-testid="business-auth-email"
        />
        <OnboardingField
          label="Contraseña"
          type={showPassword ? 'text' : 'password'}
          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          placeholder={mode === 'register' ? 'Mínimo 6 caracteres' : 'Tu contraseña'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          data-testid="business-auth-password"
          trailing={
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="shrink-0 px-3 text-[12.5px] font-medium text-[var(--chat-send)]"
              aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            >
              {showPassword ? 'Ocultar' : 'Ver'}
            </button>
          }
        />
        {mode === 'register' ? (
          <label className="mb-3 flex items-start gap-2 text-[12.5px] leading-snug text-[var(--chat-text-muted)]">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--chat-send)]"
              data-testid="business-auth-accept"
            />
            <span>
              Acepto los{' '}
              <a href={termsPagePath} target="_blank" rel="noreferrer" className="text-[var(--chat-link)] underline">
                términos
              </a>{' '}
              y la{' '}
              <a href={privacyPagePath} target="_blank" rel="noreferrer" className="text-[var(--chat-link)] underline">
                privacidad
              </a>
            </span>
          </label>
        ) : (
          <button
            type="button"
            onClick={() => void forgot()}
            className="-mt-1 mb-3 block text-[12.5px] font-medium text-[var(--chat-link)]"
          >
            ¿Olvidaste tu contraseña?
          </button>
        )}
        <OnboardingPrimaryButton type="submit" busy={busy} data-testid="business-auth-submit">
          {mode === 'register' ? 'Crear mi cuenta' : 'Entrar'}
        </OnboardingPrimaryButton>
        <div className="my-3 flex items-center gap-3 text-[12px] text-[var(--chat-text-muted)]">
          <span className="h-px flex-1 bg-[var(--chat-card-border)]" />
          o
          <span className="h-px flex-1 bg-[var(--chat-card-border)]" />
        </div>
        <button
          type="button"
          disabled={busy || googleBusy}
          onClick={() => void signInWithGoogle()}
          data-testid="business-auth-google"
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-[var(--chat-card-border)] bg-[var(--chat-card)] px-4 text-[13.5px] font-semibold text-[var(--chat-text)] transition hover:bg-[color-mix(in_srgb,var(--chat-send)_8%,transparent)] disabled:opacity-60"
        >
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34.2 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.5-.4-3.5z" />
            <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 16.1 19 13 24 13c3 0 5.8 1.1 7.9 3l5.7-5.7C34.2 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.3 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.6 39.6 16.3 44 24 44z" />
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-1.1 3.1-3.5 5.5-6.5 7.1l.1.1 6.2 5.2C39.2 37.1 44 31.5 44 24c0-1.3-.1-2.5-.4-3.5z" />
          </svg>
          {googleBusy ? 'Abriendo Google…' : 'Continuar con Google'}
        </button>
      </form>
    </OnboardingCard>
  );
}
