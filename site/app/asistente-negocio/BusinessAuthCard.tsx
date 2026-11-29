'use client';

import { merchantAppAuthHref } from '../_lib/public-site-config';

type BusinessAuthCardProps = {
  /** Kept for call-site compatibility; auth completes on app.elmenuxfa.com. */
  onAuthed?: (accessToken: string) => void;
};

/**
 * Business bot auth → same Flutter AuthScreen on app.elmenuxfa.com.
 * No second email/password form in Next.
 */
export function BusinessAuthCard(_props: BusinessAuthCardProps) {
  const href = merchantAppAuthHref('/asistente');

  return (
    <div
      className="mt-1.5 w-[min(92%,20.5rem)] shrink-0 overflow-hidden rounded-[7.5px] border border-[var(--chat-card-border)] bg-[var(--chat-card)] p-3 shadow-[0_1px_2px_rgba(0,0,0,0.12)]"
      data-business-auth-card="1"
    >
      <p className="text-[13px] font-semibold text-[var(--chat-text)]">🔐 Entrar al panel</p>
      <p className="mt-0.5 text-[12px] text-[var(--chat-text-muted)]">
        Usa el mismo inicio de sesión de tu negocio en app.elmenuxfa.com
      </p>
      <a
        href={href}
        className="mt-3 inline-flex w-full items-center justify-center rounded-lg bg-[var(--chat-send)] px-3 py-2.5 text-[13px] font-semibold text-[var(--chat-send-fg)] transition active:opacity-90"
        data-testid="business-auth-app-login"
      >
        Ir a iniciar sesión
      </a>
    </div>
  );
}
