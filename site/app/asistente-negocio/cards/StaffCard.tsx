'use client';

import { useState } from 'react';

import type { BusinessCardAction, StaffCard as StaffCardData, StaffRole } from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell, fieldClass } from './ui';

type Props = {
  card: StaffCardData;
  live: boolean;
  busy: boolean;
  onAction: (label: string, action: BusinessCardAction) => void;
};

function initials(s: string): string {
  const parts = s.replace(/@.*$/, '').split(/[\s._-]+/).filter(Boolean);
  return (parts[0]?.[0] || '?').toUpperCase() + (parts[1]?.[0] || '').toUpperCase();
}

export function StaffCard({ card, live, busy, onAction }: Props) {
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('caja');
  const disabled = !live || busy;

  return (
    <CardShell
      testId="staff"
      title={`👥 Equipo de ${card.shopName}`}
      subtitle={live ? `${card.people.length} persona(s)` : 'Lista anterior (solo lectura)'}
      footer={
        live && !inviting ? (
          <CardButton disabled={disabled} onClick={() => setInviting(true)}>
            + Invitar
          </CardButton>
        ) : null
      }
    >
      <ul className="divide-y divide-[var(--chat-card-border)] px-3 py-1">
        {card.people.map((p) => {
          const title = p.name || p.email || (p.kind === 'owner' ? 'Propietario' : 'Miembro');
          return (
            <li key={p.ref} className="flex items-center gap-2.5 py-2" data-staff-kind={p.kind}>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--chat-input)] text-[11px] font-semibold text-[var(--chat-text)]">
                {initials(title)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-[var(--chat-text)]">
                  {title}
                  {p.isYou ? <span className="ml-1 text-[11px] font-normal text-[var(--chat-text-muted)]">(tú)</span> : null}
                </p>
                <p className="truncate text-[11px] text-[var(--chat-text-muted)]">
                  {p.name && p.email ? `${p.email} · ` : ''}
                  {p.roleLabel} · {p.statusLabel}
                </p>
              </div>
              {live && p.canRevoke ? (
                <CardButton
                  disabled={disabled}
                  onClick={() =>
                    onAction(p.kind === 'invite' ? `✖️ Cancelar invitación de ${title}` : `✖️ Revocar a ${title}`, {
                      type: 'staff',
                      data: { op: 'revoke', ref: p.ref },
                    })
                  }
                >
                  {p.kind === 'invite' ? 'Cancelar' : 'Revocar'}
                </CardButton>
              ) : null}
            </li>
          );
        })}
      </ul>
      {live && inviting ? (
        <div className="space-y-2 border-t border-[var(--chat-card-border)] px-3 py-2.5">
          <div className="flex gap-2">
            <label className="block flex-[2]">
              <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Correo</span>
              <input
                className={fieldClass}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={disabled}
                placeholder="persona@correo.com"
                maxLength={120}
              />
            </label>
            <label className="block flex-1">
              <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Rol</span>
              <select className={fieldClass} value={role} onChange={(e) => setRole(e.target.value as StaffRole)} disabled={disabled}>
                {card.roles.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="text-[11px] text-[var(--chat-text-muted)]">Recibirá su propio acceso; nunca se comparten contraseñas.</p>
          <div className="flex gap-1.5">
            <CardButton
              primary
              disabled={disabled || !email.includes('@')}
              onClick={() =>
                onAction(`👥 Invitar ${email.trim()}`, { type: 'staff', data: { op: 'invite', email, role } })
              }
            >
              Revisar invitación
            </CardButton>
            <CardButton disabled={disabled} onClick={() => setInviting(false)}>
              Cancelar
            </CardButton>
          </div>
        </div>
      ) : null}
    </CardShell>
  );
}
