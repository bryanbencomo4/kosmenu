'use client';

import { useMemo, useState } from 'react';

import type {
  BusinessCardAction,
  HoursCard as HoursCardData,
  HoursCardDay,
} from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell, StatusPill, fieldClass } from './ui';

type Props = {
  card: HoursCardData;
  live: boolean;
  busy: boolean;
  onAction: (label: string, action: BusinessCardAction) => void;
};

const DEFAULT_RANGE = { start: '10:00', end: '22:00' };

function cloneDays(days: HoursCardDay[]): HoursCardDay[] {
  return days.map((d) => ({ ...d, ranges: d.ranges.map((r) => ({ ...r })) }));
}

export function HoursCard({ card, live, busy, onAction }: Props) {
  const initial = useMemo(() => cloneDays(card.days), [card.days]);
  const [days, setDays] = useState<HoursCardDay[]>(initial);
  const [editing, setEditing] = useState(false);
  const dirty = JSON.stringify(days) !== JSON.stringify(initial);
  const canEdit = live && card.canEdit;
  const disabled = !canEdit || busy;

  const update = (i: number, fn: (d: HoursCardDay) => HoursCardDay) =>
    setDays((prev) => prev.map((d, idx) => (idx === i ? fn({ ...d, ranges: d.ranges.map((r) => ({ ...r })) }) : d)));

  const toggleDay = (i: number) =>
    update(i, (d) => (d.open ? { ...d, open: false } : { ...d, open: true, ranges: d.ranges.length ? d.ranges : [{ ...DEFAULT_RANGE }] }));

  const setTime = (i: number, r: number, k: 'start' | 'end', v: string) =>
    update(i, (d) => {
      d.ranges[r] = { ...d.ranges[r]!, [k]: v };
      return d;
    });

  const copyToAll = (i: number) => {
    const src = days[i]!;
    setDays((prev) => prev.map((d) => ({ ...d, open: src.open, ranges: src.ranges.map((r) => ({ ...r })) })));
  };

  const submit = () => {
    const payload: Record<string, { open: boolean; ranges: Array<{ start: string; end: string }> }> = {};
    for (const d of days) payload[d.key] = { open: d.open, ranges: d.open ? d.ranges : [] };
    onAction('🕒 Revisar horario nuevo', { type: 'hours', data: { days: payload } });
  };

  const subtitle = card.proposed
    ? 'Propuesta — confírmala abajo para guardarla.'
    : !card.hasSchedule
      ? card.legacyText
        ? `Horario en texto libre: “${card.legacyText}”. Cárgalo por días aquí.`
        : 'Sin horario cargado todavía.'
      : live
        ? undefined
        : 'Horario anterior (solo lectura)';

  return (
    <CardShell
      testId="hours"
      title={`🕒 Horario de ${card.shopName}`}
      subtitle={subtitle}
      footer={
        canEdit ? (
          <>
            {editing || dirty ? (
              <CardButton primary disabled={disabled || !dirty} onClick={submit}>
                {dirty ? 'Revisar cambios' : 'Sin cambios'}
              </CardButton>
            ) : (
              <CardButton disabled={disabled} onClick={() => setEditing(true)}>
                ✏️ Editar horario
              </CardButton>
            )}
            {card.enLinea !== true ? (
              <CardButton
                disabled={disabled}
                onClick={() => onAction('🟢 Abrir el local', { type: 'hours', data: { enLinea: true } })}
              >
                🟢 Abrir ahora
              </CardButton>
            ) : null}
            {card.enLinea !== false ? (
              <CardButton
                disabled={disabled}
                onClick={() => onAction('🔴 Cerrar el local', { type: 'hours', data: { enLinea: false } })}
              >
                🔴 Cerrar ahora
              </CardButton>
            ) : null}
            {card.publicUrl ? (
              <a
                href={card.publicUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-[var(--chat-card-border)] px-2.5 py-1 text-[12px] text-[var(--chat-link)]"
              >
                Ver menú público ↗
              </a>
            ) : null}
          </>
        ) : card.publicUrl ? (
          <a
            href={card.publicUrl}
            target="_blank"
            rel="noreferrer"
            className="rounded-full border border-[var(--chat-card-border)] px-2.5 py-1 text-[12px] text-[var(--chat-link)]"
          >
            Ver menú público ↗
          </a>
        ) : null
      }
    >
      <div className="flex items-center justify-between px-3 pt-2">
        <span className="text-[11px] text-[var(--chat-text-muted)]">Estado ahora</span>
        {card.enLinea === null ? (
          <span className="text-[11px] text-[var(--chat-text-muted)]">Sin estado claro</span>
        ) : (
          <StatusPill on={card.enLinea} onLabel="Abierto" offLabel="Cerrado" />
        )}
      </div>
      <ul className="divide-y divide-[var(--chat-card-border)] px-3 py-1.5">
        {days.map((d, i) => (
          <li key={d.key} className="py-1.5" data-day={d.key}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--chat-text)]">{d.label}</span>
              {editing && canEdit ? (
                <div className="flex items-center gap-1.5">
                  <label className="flex items-center gap-1 text-[11px] text-[var(--chat-text-muted)]">
                    <input
                      type="checkbox"
                      checked={d.open}
                      onChange={() => toggleDay(i)}
                      disabled={disabled}
                      aria-label={`${d.label} abierto`}
                    />
                    Abierto
                  </label>
                  {d.open ? (
                    <button
                      type="button"
                      className="text-[11px] text-[var(--chat-link)] disabled:opacity-50"
                      disabled={disabled}
                      onClick={() => copyToAll(i)}
                      title="Copiar este horario a todos los días"
                    >
                      Copiar a todos
                    </button>
                  ) : null}
                </div>
              ) : (
                <span className={`text-[12px] ${d.open ? 'text-[var(--chat-text)]' : 'text-[var(--chat-text-muted)]'}`}>
                  {d.open ? d.ranges.map((r) => `${r.start}–${r.end}`).join(', ') : 'Cerrado'}
                </span>
              )}
            </div>
            {editing && canEdit && d.open ? (
              <div className="mt-1 space-y-1">
                {d.ranges.map((r, ri) => (
                  <div key={ri} className="flex items-center gap-1.5">
                    <input
                      type="time"
                      className={`${fieldClass} !w-auto`}
                      value={r.start}
                      onChange={(e) => setTime(i, ri, 'start', e.target.value)}
                      disabled={disabled}
                      aria-label={`${d.label} abre`}
                    />
                    <span className="text-[11px] text-[var(--chat-text-muted)]">a</span>
                    <input
                      type="time"
                      className={`${fieldClass} !w-auto`}
                      value={r.end}
                      onChange={(e) => setTime(i, ri, 'end', e.target.value)}
                      disabled={disabled}
                      aria-label={`${d.label} cierra`}
                    />
                    {d.ranges.length > 1 ? (
                      <button
                        type="button"
                        className="text-[11px] text-[var(--chat-text-muted)]"
                        disabled={disabled}
                        onClick={() => update(i, (x) => ({ ...x, ranges: x.ranges.filter((_, k) => k !== ri) }))}
                        aria-label="Quitar turno"
                      >
                        ✕
                      </button>
                    ) : null}
                  </div>
                ))}
                {d.ranges.length < 2 ? (
                  <button
                    type="button"
                    className="text-[11px] text-[var(--chat-link)] disabled:opacity-50"
                    disabled={disabled}
                    onClick={() => update(i, (x) => ({ ...x, ranges: [...x.ranges, { start: '18:00', end: '23:00' }] }))}
                  >
                    + Segundo turno
                  </button>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </CardShell>
  );
}
