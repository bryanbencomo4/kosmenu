'use client';

import { useState } from 'react';

import type { BusinessCardAction, PromoSurface, PromosCard as PromosCardData } from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell, StatusPill, fieldClass } from './ui';

type Props = {
  card: PromosCardData;
  live: boolean;
  busy: boolean;
  onAction: (label: string, action: BusinessCardAction) => void;
};

const SURFACES: Array<{ value: PromoSurface; label: string }> = [
  { value: 'cart', label: 'En el carrito' },
  { value: 'add_to_cart', label: 'Al agregar un producto' },
  { value: 'checkout', label: 'Antes de pagar' },
];

export function PromosCard({ card, live, busy, onAction }: Props) {
  const [creating, setCreating] = useState(card.rules.length === 0);
  const [name, setName] = useState('');
  const [surface, setSurface] = useState<PromoSurface>('cart');
  const [categoryId, setCategoryId] = useState('');
  const disabled = !live || busy;

  return (
    <CardShell
      testId="promos"
      title={`🏷️ Promociones de ${card.shopName}`}
      subtitle={
        live
          ? `${card.rules.filter((r) => r.enabled).length} activas · ${card.rules.filter((r) => !r.enabled).length} pausadas`
          : 'Lista anterior (solo lectura)'
      }
      footer={
        live && !creating ? (
          <CardButton disabled={disabled} onClick={() => setCreating(true)}>
            + Nueva promoción
          </CardButton>
        ) : null
      }
    >
      {card.rules.length ? (
        <ul className="divide-y divide-[var(--chat-card-border)] px-3 py-1">
          {card.rules.map((r) => (
            <li key={r.id} className="py-2" data-promo={r.name}>
              <div className="flex items-start justify-between gap-2">
                <p className="text-[13px] font-medium text-[var(--chat-text)]">{r.name}</p>
                <StatusPill on={r.enabled} onLabel="Activa" offLabel="Pausada" />
              </div>
              <p className="text-[11px] text-[var(--chat-text-muted)]">
                {r.surfaceLabel} · {r.triggerLabel}
                {r.conditions.length ? ` · ${r.conditions.join(' · ')}` : ''}
              </p>
              <p className="text-[11px] text-[var(--chat-text-muted)]">
                {r.targets ? `${r.targets} producto(s) sugerido(s)` : 'Sin productos sugeridos todavía'} · {r.validityLabel}
              </p>
              {live ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <CardButton
                    disabled={disabled}
                    onClick={() =>
                      onAction(r.enabled ? `⏸️ Pausar ${r.name}` : `🟢 Reactivar ${r.name}`, {
                        type: 'promo',
                        data: { op: 'toggle', ruleId: r.id, enabled: !r.enabled },
                      })
                    }
                  >
                    {r.enabled ? '⏸️ Pausar' : '🟢 Reactivar'}
                  </CardButton>
                  <CardButton
                    disabled={disabled}
                    onClick={() => onAction(`🗑️ Eliminar ${r.name}`, { type: 'promo', data: { op: 'delete', ruleId: r.id } })}
                  >
                    🗑️ Eliminar
                  </CardButton>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-3 py-2 text-[12px] text-[var(--chat-text-muted)]">Aún no hay promociones.</p>
      )}
      {live && creating ? (
        <div className="space-y-2 border-t border-[var(--chat-card-border)] px-3 py-2.5" data-promo-form>
          <label className="block">
            <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Nombre</span>
            <input
              className={fieldClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={disabled}
              maxLength={60}
              placeholder="Ej. Combo bebida + postre"
            />
          </label>
          <div className="flex gap-2">
            <label className="block flex-1">
              <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Dónde se muestra</span>
              <select className={fieldClass} value={surface} onChange={(e) => setSurface(e.target.value as PromoSurface)} disabled={disabled}>
                {SURFACES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block flex-1">
              <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Cuándo</span>
              <select className={fieldClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={disabled}>
                <option value="">En cualquier pedido</option>
                {card.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    Al pedir de {c.nombre}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex gap-1.5">
            <CardButton
              primary
              disabled={disabled || name.trim().length < 2}
              onClick={() =>
                onAction(`🏷️ Crear promoción ${name.trim()}`, {
                  type: 'promo',
                  data: { op: 'create', name, surface, categoryId: categoryId || null },
                })
              }
            >
              Revisar promoción
            </CardButton>
            {card.rules.length ? (
              <CardButton disabled={disabled} onClick={() => setCreating(false)}>
                Cancelar
              </CardButton>
            ) : null}
          </div>
        </div>
      ) : null}
    </CardShell>
  );
}
