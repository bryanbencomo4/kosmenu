'use client';

import { X } from 'lucide-react';

type ChatMediaPendingOverlayProps = {
  progress?: number;
  onCancel?: () => void;
  label?: string;
};

/**
 * WhatsApp image/file upload overlay: dimmed media + centered cancel circle
 * with an optional progress ring.
 */
export function ChatMediaPendingOverlay({
  progress = 0.35,
  onCancel,
  label = 'Cancelar envío',
}: ChatMediaPendingOverlayProps) {
  const pct = Math.max(0, Math.min(1, progress));
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const dash = circumference * pct;

  return (
    <div
      className="pointer-events-auto absolute inset-0 z-10 grid place-items-center rounded-[inherit]"
      style={{ backgroundColor: 'rgba(11, 20, 26, 0.45)' }}
      data-chat-media-pending="1"
      role="status"
      aria-live="polite"
      aria-label="Enviando archivo"
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onCancel?.();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        className="relative grid h-12 w-12 place-items-center rounded-full"
        style={{ backgroundColor: 'rgba(255,255,255,0.18)' }}
        aria-label={label}
        data-chat-media-cancel="1"
      >
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full animate-[spin_1.15s_linear_infinite]"
          viewBox="0 0 48 48"
          aria-hidden
        >
          <circle
            cx="24"
            cy="24"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="2.5"
          />
          <circle
            cx="24"
            cy="24"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.92)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${circumference}`}
            transform="rotate(-90 24 24)"
          />
        </svg>
        <X className="relative h-5 w-5 text-white" strokeWidth={2.5} />
      </button>
    </div>
  );
}

/** Format byte size like WhatsApp ("11 kB"). */
export function formatChatByteSize(bytes?: number | null): string {
  if (!Number.isFinite(bytes || NaN) || !bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(0) : Math.round(kb)} kB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
