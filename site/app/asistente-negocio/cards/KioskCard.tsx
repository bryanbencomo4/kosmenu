'use client';

import { useMemo, useState } from 'react';

import {
  KIOSK_ENTRY_KEYS,
  type BusinessCardAction,
  type KioskCard as KioskCardData,
  type KioskKey,
} from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell } from './ui';

type Props = {
  card: KioskCardData;
  live: boolean;
  busy: boolean;
  onAction: (label: string, action: BusinessCardAction) => void;
};

const ENTRY: Array<{ key: KioskKey; label: string; icon: string }> = [
  { key: 'comerAqui', label: 'Comer aquí', icon: '🍽️' },
  { key: 'paraLlevar', label: 'Para llevar', icon: '🥡' },
  { key: 'delivery', label: 'Delivery', icon: '🛵' },
  { key: 'verMenu', label: 'Ver menú', icon: '📖' },
  { key: 'catalogo', label: 'Catálogo', icon: '🗂️' },
];

const EXTRAS: Array<{ key: KioskKey; label: string; icon: string }> = [
  { key: 'calificacion', label: 'Calificación', icon: '⭐' },
  { key: 'ubicacion', label: 'Ubicación', icon: '📍' },
  { key: 'redes', label: 'Redes sociales', icon: '📱' },
  { key: 'verMetodosPago', label: 'Métodos de pago', icon: '💳' },
];

function Toggle(props: { on: boolean; label: string; icon: string; disabled: boolean; onChange: () => void; k: string }) {
  return (
    <label className="flex items-center justify-between gap-2 py-1 text-[12px] text-[var(--chat-text)]" data-kiosk={props.k}>
      <span>
        {props.icon} {props.label}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={props.on}
        aria-label={props.label}
        disabled={props.disabled}
        onClick={props.onChange}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
          props.on ? 'bg-emerald-500' : 'bg-zinc-400/50'
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${props.on ? 'left-[1.15rem]' : 'left-0.5'}`}
        />
      </button>
    </label>
  );
}

export function KioskCard({ card, live, busy, onAction }: Props) {
  const initial = useMemo(() => ({ ...card.values }), [card.values]);
  const [v, setV] = useState(initial);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const canEdit = live && card.canEdit;
  const disabled = !canEdit || busy;
  const noEntry = !KIOSK_ENTRY_KEYS.some((k) => v[k]);
  const flip = (k: KioskKey) => setV((prev) => ({ ...prev, [k]: !prev[k] }));

  return (
    <CardShell
      testId="kiosk"
      title={`🖥️ Inicio del menú · ${card.shopName}`}
      subtitle={card.proposed ? 'Propuesta — confírmala abajo para guardarla.' : !live ? 'Configuración anterior (solo lectura)' : undefined}
      footer={
        canEdit || card.publicUrl ? (
          <>
            {canEdit ? (
              <CardButton
                primary
                disabled={disabled || !dirty || noEntry}
                onClick={() => onAction('🖥️ Revisar inicio del menú', { type: 'kiosk', data: { values: v } })}
              >
                {dirty ? 'Revisar cambios' : 'Sin cambios'}
              </CardButton>
            ) : null}
            {card.publicUrl ? (
              <a
                href={card.publicUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-[var(--chat-card-border)] px-2.5 py-1 text-[12px] text-[var(--chat-link)]"
              >
                Abrir menú público ↗
              </a>
            ) : null}
          </>
        ) : null
      }
    >
      <div className="px-3 py-2" data-kiosk-preview>
        <p className="mb-1 text-[10px] uppercase tracking-wide text-[var(--chat-text-muted)]">Vista previa</p>
        <div className="rounded-lg border border-[var(--chat-card-border)] bg-[var(--chat-input)] px-3 py-3 text-center">
          {card.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={card.logoUrl} alt="" className="mx-auto mb-1 h-10 w-10 rounded-full object-cover" />
          ) : null}
          <p className="text-[13px] font-semibold text-[var(--chat-text)]">{card.shopName}</p>
          {v.calificacion ? <p className="text-[11px] text-[var(--chat-text-muted)]">⭐ Calificación</p> : null}
          <div className="mt-2 flex flex-wrap justify-center gap-1.5">
            {ENTRY.filter((e) => v[e.key]).map((e) => (
              <span key={e.key} className="rounded-full bg-[var(--chat-send)] px-2.5 py-1 text-[11px] font-semibold text-[var(--chat-send-fg)]">
                {e.icon} {e.label}
              </span>
            ))}
            {noEntry ? <span className="text-[11px] text-red-500">Sin botones para entrar al menú</span> : null}
          </div>
          {v.ubicacion || v.redes || v.verMetodosPago ? (
            <p className="mt-2 text-[11px] text-[var(--chat-text-muted)]">
              {[v.ubicacion && '📍 Ubicación', v.redes && '📱 Redes', v.verMetodosPago && '💳 Métodos de pago'].filter(Boolean).join(' · ')}
            </p>
          ) : null}
        </div>
      </div>
      <div className="border-t border-[var(--chat-card-border)] px-3 py-1.5">
        <p className="pt-1 text-[10px] uppercase tracking-wide text-[var(--chat-text-muted)]">Botones para entrar</p>
        {ENTRY.map((e) => (
          <Toggle key={e.key} k={e.key} on={v[e.key]} label={e.label} icon={e.icon} disabled={disabled} onChange={() => flip(e.key)} />
        ))}
        <p className="pt-1.5 text-[10px] uppercase tracking-wide text-[var(--chat-text-muted)]">Qué se muestra</p>
        {EXTRAS.map((e) => (
          <Toggle key={e.key} k={e.key} on={v[e.key]} label={e.label} icon={e.icon} disabled={disabled} onChange={() => flip(e.key)} />
        ))}
      </div>
    </CardShell>
  );
}
