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
      </form>
    </OnboardingCard>
  );
}
