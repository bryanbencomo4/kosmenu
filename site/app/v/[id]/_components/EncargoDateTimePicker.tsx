'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react';

import {
  formatEncargoFechaChip,
  formatEncargoHoraAmPm,
} from '../../../_lib/encargo-config';
import { EncargoTimeWheel } from './EncargoTimeWheel';

type EncargoDateTimePickerProps = {
  fechas: string[];
  timeSlots: string[];
  fecha: string;
  hora: string;
  antelacionDias: number;
  onFechaChange: (fecha: string) => void;
  onHoraChange: (hora: string) => void;
};

export function EncargoDateTimePicker({
  fechas,
  timeSlots,
  fecha,
  hora,
  antelacionDias,
  onFechaChange,
  onHoraChange,
}: EncargoDateTimePickerProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startScroll: number;
    active: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [editorOpen, setEditorOpen] = useState(true);

  const fechaValida = Boolean(fecha) && fechas.includes(fecha);
  const horaValida = Boolean(hora) && timeSlots.includes(hora);
  const complete = fechaValida && horaValida;

  const selectedChip = useMemo(
    () => (fechaValida ? formatEncargoFechaChip(fecha) : null),
    [fecha, fechaValida],
  );

  const syncScrollButtons = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setCanScrollPrev(el.scrollLeft > 4);
    setCanScrollNext(el.scrollLeft < max - 4);
  };

  const scrollByCards = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const card = el.querySelector<HTMLElement>('[data-encargo-date-card]');
    const step = (card?.offsetWidth ?? 72) + 8;
    el.scrollBy({ left: direction * step * 2, behavior: 'smooth' });
  };

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    syncScrollButtons();
    const onScroll = () => syncScrollButtons();
    el.addEventListener('scroll', onScroll, { passive: true });

    const DRAG_THRESHOLD_PX = 10;

    // Mouse-only drag-to-scroll. Touch keeps native swipe.
    // Capture starts ONLY after threshold so clicks on date cards still work.
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      suppressClickRef.current = false;
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startScroll: el.scrollLeft,
        active: false,
      };
    };
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const delta = event.clientX - drag.startX;
      if (!drag.active) {
        if (Math.abs(delta) < DRAG_THRESHOLD_PX) return;
        drag.active = true;
        suppressClickRef.current = true;
        setIsDragging(true);
        try {
          el.setPointerCapture(event.pointerId);
        } catch {
          // ignore
        }
      }
      el.scrollLeft = drag.startScroll - delta;
      event.preventDefault();
    };
    const finishPointer = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const wasActive = drag.active;
      dragRef.current = null;
      if (wasActive) {
        setIsDragging(false);
        try {
          el.releasePointerCapture(event.pointerId);
        } catch {
          // ignore
        }
        // Keep suppress for the synthetic click that follows mouseup.
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      } else {
        suppressClickRef.current = false;
      }
    };
    const onClickCapture = (event: MouseEvent) => {
      if (!suppressClickRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClickRef.current = false;
    };
    const onWheel = (event: WheelEvent) => {
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      // Don't steal vertical sheet scroll — only horizontal (or shift+wheel) pans the dates.
      const horizontal =
        Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey;
      if (!horizontal) return;
      const delta = event.shiftKey && event.deltaY !== 0 ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      el.scrollLeft += delta;
      event.preventDefault();
    };

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', finishPointer);
    el.addEventListener('pointercancel', finishPointer);
    el.addEventListener('click', onClickCapture, true);
    el.addEventListener('wheel', onWheel, { passive: false });

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncScrollButtons) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', finishPointer);
      el.removeEventListener('pointercancel', finishPointer);
      el.removeEventListener('click', onClickCapture, true);
      el.removeEventListener('wheel', onWheel);
      ro?.disconnect();
    };
  }, [fechas.length, editorOpen]);

  useEffect(() => {
    if (!fechaValida || !scrollerRef.current) return;
    const active = scrollerRef.current.querySelector<HTMLElement>(
      `[data-encargo-date="${fecha}"]`,
    );
    active?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [fecha, fechaValida, editorOpen]);

  useEffect(() => {
    if (!complete) setEditorOpen(true);
  }, [complete]);

  // Collapse when focus/pointer leaves the editor (mobile often skips focus blur).
  useEffect(() => {
    if (!editorOpen || !complete) return;
    const onPointerDown = (event: PointerEvent) => {
      const root = editorRef.current;
      if (!root) return;
      if (event.target instanceof Node && root.contains(event.target)) return;
      setEditorOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [complete, editorOpen]);

  const leadHint =
    antelacionDias > 0
      ? `Mín. ${antelacionDias} día${antelacionDias === 1 ? '' : 's'}`
      : 'Obligatorio';

  if (complete && !editorOpen) {
    return (
      <button
        type="button"
        onClick={() => setEditorOpen(true)}
        aria-label="Cambiar fecha y hora de entrega"
        className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--menu-surface-alt)] px-2.5 py-2 text-left transition active:scale-[0.99]"
      >
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--menu-primary) 16%, var(--menu-surface))',
            color: 'var(--menu-primary)',
          }}
        >
          <CalendarDays className="h-4 w-4" strokeWidth={2.4} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--menu-text-muted)]">
            Entrega por encargo
          </span>
          <span className="mt-0.5 block truncate text-[15px] font-extrabold text-[var(--menu-text)]">
            {selectedChip
              ? `${selectedChip.weekday} ${selectedChip.day} ${selectedChip.month} · ${formatEncargoHoraAmPm(hora)}`
              : formatEncargoHoraAmPm(hora)}
          </span>
        </span>
        <ChevronRight
          className="h-5 w-5 shrink-0"
          style={{ color: 'var(--menu-primary)' }}
          strokeWidth={2.6}
          aria-hidden
        />
      </button>
    );
  }

  return (
    <section
      ref={editorRef}
      className="space-y-3"
      onBlur={(event) => {
        if (!complete) return;
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setEditorOpen(false);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarDays
            className="h-4 w-4 shrink-0"
            style={{ color: 'var(--menu-primary)' }}
            strokeWidth={2.4}
          />
          <p className="text-sm font-extrabold text-[var(--menu-text)]">Fecha de entrega</p>
        </div>
        <p className="text-xs font-semibold text-[var(--menu-text-muted)]">{leadHint}</p>
      </div>

      {fechas.length === 0 ? (
        <p className="rounded-2xl bg-[var(--menu-surface-alt)] px-3.5 py-3 text-sm font-semibold text-[var(--menu-text-muted)]">
          No hay fechas disponibles con el horario actual.
        </p>
      ) : (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Fechas anteriores"
            disabled={!canScrollPrev}
            onClick={() => scrollByCards(-1)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--menu-border)] bg-[var(--menu-surface)] text-[var(--menu-text)] transition disabled:opacity-30"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={2.6} />
          </button>
          <div
            ref={scrollerRef}
            className={`flex min-w-0 flex-1 touch-pan-x snap-x snap-mandatory gap-2.5 overflow-x-auto px-1 py-1.5 select-none [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
              isDragging ? 'cursor-grabbing snap-none' : 'cursor-grab'
            }`}
            role="listbox"
            aria-label="Fecha de encargo"
          >
            {fechas.map((value) => {
              const chip = formatEncargoFechaChip(value);
              const active = fecha === value;
              return (
                <button
                  key={value}
                  type="button"
                  data-encargo-date={value}
                  data-encargo-date-card=""
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onFechaChange(value);
                    onHoraChange('');
                    setEditorOpen(true);
                  }}
                  className="box-border w-[4.35rem] shrink-0 snap-start rounded-[18px] border-2 px-2 py-2.5 text-center transition active:scale-[0.98]"
                  style={
                    active
                      ? {
                          borderColor: 'var(--menu-primary)',
                          backgroundColor: 'var(--menu-surface)',
                          color: 'var(--menu-text)',
                        }
                      : {
                          borderColor: 'var(--menu-border)',
                          backgroundColor: 'var(--menu-surface)',
                          color: 'var(--menu-text-muted)',
                        }
                  }
                >
                  <span className="block text-[10px] font-black uppercase tracking-[0.1em]">
                    {chip.weekday}
                  </span>
                  <span
                    className="mt-0.5 block text-[1.35rem] font-black leading-none"
                    style={{ color: active ? 'var(--menu-text)' : undefined }}
                  >
                    {chip.day}
                  </span>
                  <span className="mt-0.5 block text-[11px] font-bold">{chip.month}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-label="Fechas siguientes"
            disabled={!canScrollNext}
            onClick={() => scrollByCards(1)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--menu-border)] bg-[var(--menu-surface)] text-[var(--menu-text)] transition disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={2.6} />
          </button>
        </div>
      )}

      <div className="border-t border-[var(--menu-border)]" />

      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <Clock3
            className="h-4 w-4 shrink-0"
            style={{ color: 'var(--menu-primary)' }}
            strokeWidth={2.4}
          />
          <p className="text-sm font-extrabold text-[var(--menu-text)]">Horario de entrega</p>
        </div>

        {!fechaValida ? (
          <p className="rounded-2xl border border-dashed border-[var(--menu-border)] bg-[var(--menu-surface-alt)] px-3.5 py-2.5 text-sm font-semibold text-[var(--menu-text-muted)]">
            Elige una fecha primero
          </p>
        ) : (
          <EncargoTimeWheel
            timeSlots={timeSlots}
            value={hora}
            onChange={onHoraChange}
          />
        )}
      </div>
    </section>
  );
}
