'use client';

import { useMemo, useState } from 'react';

import type {
  BusinessCardAction,
  ProductFormCard as ProductFormCardData,
  ProductFormValues,
} from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell, fieldClass } from './ui';

type Props = {
  card: ProductFormCardData;
  live: boolean;
  busy: boolean;
  onAction: (label: string, action: BusinessCardAction) => void;
};

type Draft = {
  nombre: string;
  precio: string;
  categoriaId: string;
  descripcion: string;
  precioComparacion: string;
};

function toDraft(v: ProductFormValues): Draft {
  return {
    nombre: v.nombre,
    precio: v.precio != null ? String(v.precio) : '',
    categoriaId: v.categoriaId ?? '',
    descripcion: v.descripcion,
    precioComparacion: v.precioComparacion ? String(v.precioComparacion) : '',
  };
}

export function ProductFormCard({ card, live, busy, onAction }: Props) {
  const initial = useMemo(() => toDraft(card.values), [card.values]);
  const [draft, setDraft] = useState<Draft>(initial);
  const dirty = (Object.keys(initial) as Array<keyof Draft>).some((k) => draft[k] !== initial[k]);
  const disabled = !live || busy;
  const set = (k: keyof Draft) => (e: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [k]: e.target.value }));

  const submit = () => {
    onAction(card.mode === 'create' ? '✏️ Revisar producto nuevo' : `✏️ Revisar cambios de ${initial.nombre || 'producto'}`, {
      type: 'product_form',
      data: {
        mode: card.mode,
        ...(card.productId ? { productId: card.productId } : {}),
        nombre: draft.nombre,
        precio: draft.precio,
        categoriaId: draft.categoriaId || null,
        descripcion: draft.descripcion,
        precioComparacion: draft.precioComparacion,
      },
    });
  };

  return (
    <CardShell
      testId="product_form"
      title={card.mode === 'create' ? '🍽️ Producto nuevo' : `✏️ Ficha de ${initial.nombre || 'producto'}`}
      subtitle={
        live
          ? dirty
            ? 'Tienes cambios sin revisar — toca “Revisar cambios”.'
            : 'Revisa los campos; si algo está mal, corrígelo aquí.'
          : 'Ficha anterior (solo lectura)'
      }
      footer={
        live ? (
          <CardButton primary disabled={disabled || (!dirty && card.mode === 'edit')} onClick={submit}>
            {dirty || card.mode === 'create' ? 'Revisar cambios' : 'Sin cambios'}
          </CardButton>
        ) : null
      }
    >
      <div className="space-y-2 px-3 py-2.5">
        <label className="block">
          <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Nombre</span>
          <input
            className={fieldClass}
            value={draft.nombre}
            onChange={set('nombre')}
            disabled={disabled}
            maxLength={120}
            placeholder="Ej. Pizza Margarita"
            data-field="nombre"
          />
        </label>
        <div className="flex gap-2">
          <label className="block flex-1">
            <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Precio ({card.currency})</span>
            <input
              className={fieldClass}
              value={draft.precio}
              onChange={set('precio')}
              disabled={disabled}
              inputMode="decimal"
              placeholder="0"
              data-field="precio"
            />
          </label>
          <label className="block flex-1">
            <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Precio tachado</span>
            <input
              className={fieldClass}
              value={draft.precioComparacion}
              onChange={set('precioComparacion')}
              disabled={disabled}
              inputMode="decimal"
              placeholder="Opcional"
              data-field="precioComparacion"
            />
          </label>
        </div>
        <label className="block">
          <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Categoría</span>
          <select
            className={fieldClass}
            value={draft.categoriaId}
            onChange={set('categoriaId')}
            disabled={disabled}
            data-field="categoriaId"
          >
            {card.mode === 'create' && !card.categories.length ? <option value="">Sin categoría</option> : null}
            {card.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-0.5 block text-[11px] text-[var(--chat-text-muted)]">Descripción</span>
          <textarea
            className={`${fieldClass} min-h-[3.5rem] resize-y`}
            value={draft.descripcion}
            onChange={set('descripcion')}
            disabled={disabled}
            maxLength={1000}
            placeholder="Opcional: ingredientes, tamaño…"
            data-field="descripcion"
          />
        </label>
      </div>
    </CardShell>
  );
}
