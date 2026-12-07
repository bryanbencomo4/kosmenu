'use client';

import { useMemo, useState } from 'react';

import type {
  BusinessCardAction,
  DeliveryCard as DeliveryCardData,
  DeliveryPricing,
} from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell, StatusPill, fieldClass, money } from './ui';

type Props = {
  card: DeliveryCardData;
  live: boolean;
  busy: boolean;
  onAction: (label: string, action: BusinessCardAction) => void;
};

const MODE_LABEL: Record<DeliveryPricing, string> = {
  fixed: 'Tarifa fija',
  distance: 'Por kilómetro',
  zones: 'Por intervalos de distancia',
  area_zones: 'Zonas en el mapa',
  free: 'Gratis',
};

type ZoneDraft = { name: string; minDistance: string; maxDistance: string; price: string };
type Draft = {
  enabled: boolean;
  pricingType: DeliveryPricing;
  fixedPrice: string;
  basePrice: string;
  includedKm: string;
  extraPricePerKm: string;
  zones: ZoneDraft[];
  minOrder: string;
  freeEnabled: boolean;
  freeMinimum: string;
};

const s = (n: number) => (Number.isFinite(n) ? String(n) : '');

function NumberField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  field: string;
}) {
  return (
    <label className="block flex-1">
      <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">{props.label}</span>
      <input
        className={fieldClass}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        disabled={props.disabled}
        inputMode="decimal"
        data-field={props.field}
      />
    </label>
  );
}

export function DeliveryCard({ card, live, busy, onAction }: Props) {
  const v = card.values;
  const initial = useMemo<Draft>(
    () => ({
      enabled: v.enabled,
      pricingType: v.pricingType,
      fixedPrice: s(v.fixedPrice),
      basePrice: s(v.distance.basePrice),
      includedKm: s(v.distance.includedKm),
      extraPricePerKm: s(v.distance.extraPricePerKm),
      zones: v.zones.map((z) => ({
        name: z.name,
        minDistance: s(z.minDistance),
        maxDistance: s(z.maxDistance),
        price: s(z.price),
      })),
      minOrder: v.minOrder ? s(v.minOrder) : '',
      freeEnabled: v.freeDelivery.enabled,
      freeMinimum: v.freeDelivery.minimumOrder ? s(v.freeDelivery.minimumOrder) : '',
    }),
    [v],
  );
  const [d, setD] = useState<Draft>(initial);
  const [editing, setEditing] = useState(false);
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);
  const canEdit = live && card.canEdit;
  const disabled = !canEdit || busy;
  const set = <K extends keyof Draft>(k: K, val: Draft[K]) => setD((prev) => ({ ...prev, [k]: val }));
  const setZone = (i: number, k: keyof ZoneDraft, val: string) =>
    setD((prev) => ({ ...prev, zones: prev.zones.map((z, idx) => (idx === i ? { ...z, [k]: val } : z)) }));

  const addZone = () =>
    setD((prev) => {
      const last = prev.zones[prev.zones.length - 1];
      const from = last ? last.maxDistance : '0';
      const to = String((Number(from) || 0) + 3);
      return { ...prev, zones: [...prev.zones, { name: `Zona ${prev.zones.length + 1}`, minDistance: from, maxDistance: to, price: '' }] };
    });

  const submit = () =>
    onAction('🛵 Revisar delivery', {
      type: 'delivery',
      data: {
        enabled: d.enabled,
        pricingType: d.pricingType,
        fixedPrice: d.fixedPrice,
        distance: { basePrice: d.basePrice, includedKm: d.includedKm, extraPricePerKm: d.extraPricePerKm },
        zones: d.zones,
        minOrder: d.minOrder,
        freeDelivery: { enabled: d.freeEnabled, minimumOrder: d.freeMinimum },
      },
    });

  const modes: DeliveryPricing[] = ['fixed', 'distance', 'zones', 'free'];
  if (card.areaZones.length) modes.push('area_zones');

  const readOnly = (
    <div className="space-y-1 px-3 py-2.5 text-[12px] text-[var(--chat-text)]">
      <p>
        <span className="text-[var(--chat-text-muted)]">Modo:</span> {MODE_LABEL[v.pricingType]}
      </p>
      {v.pricingType === 'fixed' ? <p>Tarifa: {money(v.fixedPrice, card.currency)}</p> : null}
      {v.pricingType === 'distance' ? (
        <p>
          Base {money(v.distance.basePrice, card.currency)} (incluye {v.distance.includedKm} km) +{' '}
          {money(v.distance.extraPricePerKm, card.currency)} por km extra
        </p>
      ) : null}
      {v.pricingType === 'zones' ? (
        <ul className="space-y-0.5">
          {v.zones.map((z, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span>
                {z.name} · {z.minDistance}–{z.maxDistance} km
              </span>
              <span className="font-medium">{money(z.price, card.currency)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {v.pricingType === 'area_zones' ? (
        <ul className="space-y-0.5">
          {card.areaZones.map((z, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span>📍 {z.name}</span>
              <span className="font-medium">{money(z.price, card.currency)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {v.minOrder > 0 ? <p>Pedido mínimo: {money(v.minOrder, card.currency)}</p> : null}
      {v.freeDelivery.enabled ? <p>Gratis desde {money(v.freeDelivery.minimumOrder, card.currency)}</p> : null}
      <p className="text-[11px] text-[var(--chat-text-muted)]">
        Preparación ~{card.estimatedTimes.preparationMinutes} min · entrega ~{card.estimatedTimes.deliveryMinutes} min
      </p>
    </div>
  );

  const form = (
    <div className="space-y-2 px-3 py-2.5">
      <label className="flex items-center gap-2 text-[13px] text-[var(--chat-text)]">
        <input type="checkbox" checked={d.enabled} onChange={(e) => set('enabled', e.target.checked)} disabled={disabled} data-field="enabled" />
        Delivery activo
      </label>
      <label className="block">
        <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Modo de tarifa</span>
        <select
          className={fieldClass}
          value={d.pricingType}
          onChange={(e) => set('pricingType', e.target.value as DeliveryPricing)}
          disabled={disabled}
          data-field="pricingType"
        >
          {modes.map((m) => (
            <option key={m} value={m}>
              {MODE_LABEL[m]}
            </option>
          ))}
        </select>
      </label>
      {d.pricingType === 'fixed' ? (
        <NumberField label={`Tarifa (${card.currency})`} value={d.fixedPrice} onChange={(x) => set('fixedPrice', x)} disabled={disabled} field="fixedPrice" />
      ) : null}
      {d.pricingType === 'distance' ? (
        <div className="flex gap-2">
          <NumberField label="Base" value={d.basePrice} onChange={(x) => set('basePrice', x)} disabled={disabled} field="basePrice" />
          <NumberField label="Km incluidos" value={d.includedKm} onChange={(x) => set('includedKm', x)} disabled={disabled} field="includedKm" />
          <NumberField label="Por km extra" value={d.extraPricePerKm} onChange={(x) => set('extraPricePerKm', x)} disabled={disabled} field="extraPricePerKm" />
        </div>
      ) : null}
      {d.pricingType === 'zones' ? (
        <div className="space-y-1.5">
          {d.zones.map((z, i) => (
            <div key={i} className="flex items-end gap-1.5" data-zone={i}>
              <label className="block flex-[1.4]">
                <span className="mb-0.5 block text-[10px] text-[var(--chat-text-muted)]">Nombre</span>
                <input className={fieldClass} value={z.name} onChange={(e) => setZone(i, 'name', e.target.value)} disabled={disabled} maxLength={40} />
              </label>
              <label className="block flex-1">
                <span className="mb-0.5 block text-[10px] text-[var(--chat-text-muted)]">Desde km</span>
                <input className={fieldClass} value={z.minDistance} onChange={(e) => setZone(i, 'minDistance', e.target.value)} disabled={disabled} inputMode="decimal" />
              </label>
              <label className="block flex-1">
                <span className="mb-0.5 block text-[10px] text-[var(--chat-text-muted)]">Hasta km</span>
                <input className={fieldClass} value={z.maxDistance} onChange={(e) => setZone(i, 'maxDistance', e.target.value)} disabled={disabled} inputMode="decimal" />
              </label>
              <label className="block flex-1">
                <span className="mb-0.5 block text-[10px] text-[var(--chat-text-muted)]">Precio</span>
                <input className={fieldClass} value={z.price} onChange={(e) => setZone(i, 'price', e.target.value)} disabled={disabled} inputMode="decimal" />
              </label>
              <button
                type="button"
                className="pb-1.5 text-[12px] text-[var(--chat-text-muted)]"
                disabled={disabled}
                onClick={() => setD((prev) => ({ ...prev, zones: prev.zones.filter((_, k) => k !== i) }))}
                aria-label={`Quitar ${z.name}`}
              >
                ✕
              </button>
            </div>
          ))}
          {d.zones.length < 10 ? (
            <button type="button" className="text-[12px] text-[var(--chat-link)] disabled:opacity-50" disabled={disabled} onClick={addZone}>
              + Agregar intervalo
            </button>
          ) : null}
        </div>
      ) : null}
      {d.pricingType === 'area_zones' ? (
        <p className="text-[11px] text-[var(--chat-text-muted)]">
          Las zonas del mapa ({card.areaZones.map((z) => z.name).join(', ')}) se dibujan en el panel; aquí solo se activan o desactivan.
        </p>
      ) : null}
      <NumberField label={`Pedido mínimo (${card.currency}, opcional)`} value={d.minOrder} onChange={(x) => set('minOrder', x)} disabled={disabled} field="minOrder" />
      <label className="flex items-center gap-2 text-[12px] text-[var(--chat-text)]">
        <input type="checkbox" checked={d.freeEnabled} onChange={(e) => set('freeEnabled', e.target.checked)} disabled={disabled} />
        Delivery gratis desde un monto
      </label>
      {d.freeEnabled ? (
        <NumberField label={`Gratis desde (${card.currency})`} value={d.freeMinimum} onChange={(x) => set('freeMinimum', x)} disabled={disabled} field="freeMinimum" />
      ) : null}
    </div>
  );

  return (
    <CardShell
      testId="delivery"
      title={`🛵 Delivery de ${card.shopName}`}
      subtitle={card.proposed ? 'Propuesta — confírmala abajo para guardarla.' : !live ? 'Configuración anterior (solo lectura)' : undefined}
      footer={
        canEdit ? (
          editing ? (
            <CardButton primary disabled={disabled || !dirty} onClick={submit}>
              {dirty ? 'Revisar cambios' : 'Sin cambios'}
            </CardButton>
          ) : (
            <CardButton disabled={disabled} onClick={() => setEditing(true)}>
              ✏️ Editar delivery
            </CardButton>
          )
        ) : null
      }
    >
      <div className="flex items-center justify-between px-3 pt-2">
        <span className="text-[11px] text-[var(--chat-text-muted)]">Estado</span>
        <StatusPill on={v.enabled} onLabel="Activo" offLabel="Inactivo" />
      </div>
      {editing && canEdit ? form : readOnly}
    </CardShell>
  );
}
