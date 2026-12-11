'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

const ITEM_H = 36;
const VIEW_H = ITEM_H * 3;
const ANGLE = 20;
const RADIUS = ITEM_H / (2 * Math.tan(((ANGLE / 2) * Math.PI) / 180));
const RENDER_SPAN = 3;
const MINUTE_STEPS = [0, 10, 20, 30, 40, 50] as const;

type Period = 'AM' | 'PM';

type SlotParts = {
  hhmm: string;
  h24: number;
  h12: number;
  minute: number;
  period: Period;
};

function parseSlot(hhmm: string): SlotParts | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return null;
  const h24 = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(h24) || !Number.isFinite(minute)) return null;
  const period: Period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    hhmm: `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    h24,
    h12,
    minute,
    period,
  };
}

function toHhmm(h24: number, minute: number): string {
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function uniqueSorted(values: number[]): number[] {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}

function nearestInList<T>(list: T[], current: T, fallback: T): T {
  if (list.length === 0) return fallback;
  if (list.includes(current)) return current;
  return list[0]!;
}

function nearestNumber(list: number[], current: number, fallback: number): number {
  if (list.length === 0) return fallback;
  if (list.includes(current)) return current;
  return list.reduce((best, value) =>
    Math.abs(value - current) < Math.abs(best - current) ? value : best,
  );
}

function mod(n: number, m: number) {
  if (m <= 0) return 0;
  return ((n % m) + m) % m;
}

function h24ToLabel(h24: number): string {
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return String(h12).padStart(2, '0');
}

type WheelColumnProps = {
  ariaLabel: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
  getLabel?: (value: string) => string;
  widthClass?: string;
};

function WheelColumn({
  ariaLabel,
  options,
  value,
  onChange,
  getLabel,
  widthClass = 'w-14',
}: WheelColumnProps) {
  const count = options.length;
  const baseIndex = Math.max(0, options.indexOf(value));
  const positionRef = useRef(baseIndex);
  const [position, setPosition] = useState(baseIndex);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startPos: number;
    lastY: number;
    lastTs: number;
    velocity: number;
  } | null>(null);
  const frameRef = useRef(0);
  const valueRef = useRef(value);
  valueRef.current = value;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const setPos = useCallback((next: number, animate: boolean) => {
    positionRef.current = next;
    setPosition(next);
    setDragging(!animate);
  }, []);

  const commitIndex = useCallback(
    (rawIndex: number) => {
      const list = optionsRef.current;
      if (list.length === 0) return;
      const snapped = Math.round(rawIndex);
      const optionIndex = mod(snapped, list.length);
      setPos(snapped, true);
      const nextValue = list[optionIndex];
      if (nextValue && nextValue !== valueRef.current) {
        onChangeRef.current(nextValue);
      }
    },
    [setPos],
  );

  useEffect(() => {
    if (dragRef.current || count === 0) return;
    const optionIndex = Math.max(0, options.indexOf(value));
    const currentMod = mod(Math.round(positionRef.current), count);
    if (currentMod === optionIndex) return;
    let delta = optionIndex - currentMod;
    if (delta > count / 2) delta -= count;
    if (delta < -count / 2) delta += count;
    setPos(Math.round(positionRef.current) + delta, true);
  }, [value, options, count, setPos]);

  useEffect(() => {
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startPos: positionRef.current,
      lastY: event.clientY,
      lastTs: performance.now(),
      velocity: 0,
    };
    setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const deltaRows = (event.clientY - drag.startY) / ITEM_H;
    const next = drag.startPos - deltaRows;
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTs);
    drag.velocity = ((event.clientY - drag.lastY) / dt) * (16 / ITEM_H);
    drag.lastY = event.clientY;
    drag.lastTs = now;
    positionRef.current = next;
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => setPosition(positionRef.current));
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    commitIndex(positionRef.current - drag.velocity * 10);
  };

  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (delta === 0) return;
    commitIndex(Math.round(positionRef.current) + (delta > 0 ? 1 : -1));
  };

  const center = Math.round(position);
  const items: Array<{ key: string; option: string; distance: number }> = [];
  if (count > 0) {
    for (let i = center - RENDER_SPAN; i <= center + RENDER_SPAN; i += 1) {
      const optionIndex = mod(i, count);
      items.push({
        key: `${i}-${options[optionIndex]}`,
        option: options[optionIndex]!,
        distance: i - position,
      });
    }
  }

  return (
    <div
      className={`${widthClass} relative overflow-hidden`}
      style={{
        height: VIEW_H,
        touchAction: 'none',
        perspective: '900px',
        perspectiveOrigin: '50% 50%',
      }}
      role="listbox"
      aria-label={ariaLabel}
      aria-activedescendant={`${ariaLabel}-${value}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
    >
      <div
        className="relative h-full w-full"
        style={{
          transformStyle: 'preserve-3d',
          transform: `translateZ(${-RADIUS}px)`,
        }}
      >
        {items.map((item) => {
          const active = Math.abs(item.distance) < 0.5;
          const abs = Math.abs(item.distance);
          const opacity = Math.max(0, 1 - abs * 0.42);
          const rotate = item.distance * ANGLE;
          const label = getLabel ? getLabel(item.option) : item.option;
          return (
            <button
              key={item.key}
              id={active ? `${ariaLabel}-${item.option}` : undefined}
              type="button"
              role="option"
              aria-selected={active}
              tabIndex={-1}
              onClick={(event) => {
                event.preventDefault();
                commitIndex(center + Math.round(item.distance));
              }}
              className="absolute inset-x-0 flex items-center justify-center text-[17px] font-extrabold tabular-nums"
              style={{
                top: '50%',
                height: ITEM_H,
                marginTop: -ITEM_H / 2,
                color: active ? 'var(--menu-text)' : 'var(--menu-text-muted)',
                opacity,
                transform: `rotateX(${-rotate}deg) translateZ(${RADIUS}px)`,
                transition: dragging
                  ? 'none'
                  : 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 180ms ease',
                backfaceVisibility: 'hidden',
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

type EncargoTimeWheelProps = {
  timeSlots: string[];
  value: string;
  onChange: (hora: string) => void;
};

export function EncargoTimeWheel({ timeSlots, value, onChange }: EncargoTimeWheelProps) {
  const slots = useMemo(() => {
    const parsed = timeSlots
      .map(parseSlot)
      .filter((row): row is SlotParts => Boolean(row));
    const byKey = new Map<string, SlotParts>();
    for (const row of parsed) byKey.set(row.hhmm, row);
    return Array.from(byKey.values()).sort((a, b) => a.hhmm.localeCompare(b.hhmm));
  }, [timeSlots]);

  const selected = useMemo(() => {
    const current = parseSlot(value);
    if (current && slots.some((slot) => slot.hhmm === current.hhmm)) return current;
    return slots[0] ?? null;
  }, [slots, value]);

  useEffect(() => {
    if (!selected) return;
    if (value && slots.some((slot) => slot.hhmm === value)) return;
    onChange(selected.hhmm);
  }, [onChange, selected, slots, value]);

  // All day hours (AM+PM) as 24h keys so 9 AM and 9 PM are distinct.
  const hourOptions = useMemo(
    () => uniqueSorted(slots.map((slot) => slot.h24)).map((h) => String(h).padStart(2, '0')),
    [slots],
  );

  const periodOptions = useMemo(() => {
    const periods = new Set<Period>();
    for (const slot of slots) periods.add(slot.period);
    return (['AM', 'PM'] as const).filter((period) => periods.has(period));
  }, [slots]);

  const selectedH24 = selected?.h24 ?? Number(hourOptions[0] ?? 12);
  const selectedMinute = selected?.minute ?? 0;

  const minuteOptions = useMemo(() => {
    const minutesForHour = uniqueSorted(
      slots.filter((slot) => slot.h24 === selectedH24).map((slot) => slot.minute),
    );
    const stepped = MINUTE_STEPS.filter((minute) => minutesForHour.includes(minute));
    if (stepped.length > 0) {
      return stepped.map((m) => String(m).padStart(2, '0'));
    }
    // Fallback if slots aren't on a 10-minute grid.
    return minutesForHour.map((m) => String(m).padStart(2, '0'));
  }, [slots, selectedH24]);

  const emitTime = (h24: number, minute: number) => {
    const exact = toHhmm(h24, minute);
    if (slots.some((slot) => slot.hhmm === exact)) {
      if (exact !== value) onChange(exact);
      return;
    }
    const sameHour = slots.filter((slot) => slot.h24 === h24);
    const pool = sameHour.length > 0 ? sameHour : slots;
    const fallback =
      pool.find((slot) => slot.minute === minute) ??
      pool.reduce((best, slot) =>
        Math.abs(slot.minute - minute) < Math.abs(best.minute - minute) ? slot : best,
      );
    if (fallback && fallback.hhmm !== value) onChange(fallback.hhmm);
  };

  if (slots.length === 0 || !selected) {
    return (
      <p className="rounded-2xl bg-[var(--menu-surface-alt)] px-3.5 py-2.5 text-sm font-semibold text-[var(--menu-text-muted)]">
        Sin horarios ese día
      </p>
    );
  }

  const hourValue = nearestInList(
    hourOptions,
    String(selectedH24).padStart(2, '0'),
    hourOptions[0] ?? '12',
  );
  const minuteValue = nearestInList(
    minuteOptions,
    String(nearestNumber(
      minuteOptions.map(Number),
      selectedMinute,
      Number(minuteOptions[0] ?? 0),
    )).padStart(2, '0'),
    minuteOptions[0] ?? '00',
  );
  const periodValue = nearestInList(
    periodOptions,
    selected.period,
    periodOptions[0] ?? 'AM',
  );

  return (
    <div
      className="relative mx-auto w-full max-w-[260px] select-none"
      role="group"
      aria-label="Selector de hora"
      onTouchMove={(event) => event.stopPropagation()}
    >
      <div
        className="pointer-events-none absolute inset-x-2 top-1/2 z-0 h-9 -translate-y-1/2 rounded-xl border"
        style={{
          borderColor: 'var(--menu-primary)',
          backgroundColor: 'color-mix(in srgb, var(--menu-primary) 14%, transparent)',
        }}
        aria-hidden
      />
      <div
        className="pointer-events-none absolute inset-x-0 top-0 z-[5] h-8"
        style={{
          background:
            'linear-gradient(to bottom, var(--menu-surface), color-mix(in srgb, var(--menu-surface) 10%, transparent))',
        }}
        aria-hidden
      />
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] h-8"
        style={{
          background:
            'linear-gradient(to top, var(--menu-surface), color-mix(in srgb, var(--menu-surface) 10%, transparent))',
        }}
        aria-hidden
      />

      <div className="relative z-10 flex items-stretch justify-center gap-1 px-1">
        <WheelColumn
          ariaLabel="Hora"
          options={hourOptions}
          value={hourValue}
          getLabel={(h24Value) => h24ToLabel(Number(h24Value))}
          onChange={(next) => {
            const h24 = Number(next);
            const minutesForHour = uniqueSorted(
              slots.filter((slot) => slot.h24 === h24).map((slot) => slot.minute),
            );
            const minute = nearestNumber(minutesForHour, selectedMinute, minutesForHour[0] ?? 0);
            emitTime(h24, minute);
          }}
        />
        <div
          className="flex w-3 shrink-0 items-center justify-center text-lg font-black"
          style={{ color: 'var(--menu-primary)', height: VIEW_H }}
          aria-hidden
        >
          :
        </div>
        <WheelColumn
          ariaLabel="Minutos"
          options={minuteOptions}
          value={minuteValue}
          onChange={(next) => emitTime(selectedH24, Number(next))}
        />
        <WheelColumn
          ariaLabel="AM o PM"
          options={periodOptions}
          value={periodValue}
          widthClass="w-12"
          onChange={(next) => {
            const period = next === 'PM' ? 'PM' : 'AM';
            // Keep the same clock face hour (e.g. 9) but jump AM↔PM when available.
            const h12 = selected.h12;
            const candidates = slots.filter(
              (slot) => slot.period === period && slot.h12 === h12,
            );
            const pool =
              candidates.length > 0
                ? candidates
                : slots.filter((slot) => slot.period === period);
            const target =
              pool.find((slot) => slot.minute === selectedMinute) ??
              pool[0] ??
              slots.find((slot) => slot.period === period) ??
              slots[0];
            if (target) emitTime(target.h24, target.minute);
          }}
        />
      </div>
    </div>
  );
}
