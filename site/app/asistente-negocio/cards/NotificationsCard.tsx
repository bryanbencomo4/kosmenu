'use client';

import { useEffect, useState } from 'react';

import type { NotificationsCard as NotificationsCardData } from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell, StatusPill } from './ui';

type Props = {
  card: NotificationsCardData;
  live: boolean;
  busy: boolean;
  onText: (text: string) => void;
};

type BrowserState = 'granted' | 'denied' | 'default' | 'unsupported' | 'install-required' | 'unknown';

const BROWSER_LABEL: Record<BrowserState, string> = {
  granted: 'Permitidas',
  denied: 'Bloqueadas',
  default: 'Sin decidir',
  unsupported: 'No compatible',
  'install-required': 'Requiere instalar la app',
  unknown: '—',
};

/** Same checks as the panel's merchant-notifications.js, read-only. */
function readBrowserState(): BrowserState {
  if (typeof window === 'undefined') return 'unknown';
  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches;
  if (isIos && !standalone) return 'install-required';
  if (!window.isSecureContext || !('Notification' in window) || !('serviceWorker' in navigator)) return 'unsupported';
  return Notification.permission as BrowserState;
}

export function NotificationsCard({ card, live, busy, onText }: Props) {
  const [browser, setBrowser] = useState<BrowserState>('unknown');
  useEffect(() => setBrowser(readBrowserState()), []);
  const on = card.devicesKnown && card.devices.length > 0;

  return (
    <CardShell testId="notifications" title={`🔔 Notificaciones · ${card.shopName}`}>
      <div className="px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[12px] font-medium text-[var(--chat-text)]">Avisos de pedidos nuevos</p>
          {card.devicesKnown ? (
            <StatusPill on={on} onLabel="Activos" offLabel="Sin activar" />
          ) : (
            <span className="text-[11px] text-[var(--chat-text-muted)]">Sin confirmar</span>
          )}
        </div>
        {card.devices.length ? (
          <ul className="mt-1 space-y-0.5" data-notif-devices>
            {card.devices.map((d, i) => (
              <li key={i} className="flex justify-between text-[11px] text-[var(--chat-text-muted)]">
                <span>📱 {d.label}</span>
                <span>actualizado {d.updatedLabel}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[11px] text-[var(--chat-text-muted)]">
            {card.devicesKnown
              ? `Ningún dispositivo tuyo los tiene. Entra al panel (${card.panelHost}) y acepta el permiso cuando te lo pida.`
              : 'No pude leer tus dispositivos ahora.'}
          </p>
        )}
      </div>

      <div className="border-t border-[var(--chat-card-border)] px-3 py-2" data-notif-browser={browser}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[12px] text-[var(--chat-text)]">Este navegador</p>
          <span className="text-[11px] font-medium text-[var(--chat-text)]">{BROWSER_LABEL[browser]}</span>
        </div>
        <p className="text-[11px] text-[var(--chat-text-muted)]">
          {browser === 'install-required'
            ? 'En iPhone/iPad los avisos solo funcionan con la app añadida a la pantalla de inicio (Compartir → Añadir a inicio).'
            : browser === 'denied'
              ? 'Están bloqueadas: actívalas en los ajustes del sitio del navegador (icono del candado).'
              : `Es el permiso de este sitio. Los avisos de pedidos se activan en ${card.panelHost}.`}
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5 border-t border-[var(--chat-card-border)] px-3 py-2">
        <a
          href={card.panelUrl}
          target="_blank"
          rel="noreferrer"
          className="rounded-full bg-[var(--chat-send)] px-3 py-1 text-[12px] font-semibold text-[var(--chat-send-fg)]"
        >
          Abrir panel para activar ↗
        </a>
        {live ? (
          <>
            <CardButton disabled={busy} onClick={() => onText('pedidos pendientes')}>
              🧾 Pedidos pendientes
            </CardButton>
            <CardButton disabled={busy} onClick={() => onText('pedidos de hoy')}>
              📅 Pedidos de hoy
            </CardButton>
          </>
        ) : null}
      </div>
      <p className="border-t border-[var(--chat-card-border)] px-3 py-1.5 text-[11px] text-[var(--chat-text-muted)]">
        Los avisos por WhatsApp se configuran en la supervisión de chats.
      </p>
    </CardShell>
  );
}
