'use client';

import { useState } from 'react';

import type { ShareCard as ShareCardData } from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell } from './ui';

type Props = {
  card: ShareCardData;
  live: boolean;
  busy: boolean;
  onText: (text: string) => void;
};

const linkClass =
  'rounded-full border border-[var(--chat-card-border)] px-2.5 py-1 text-[12px] text-[var(--chat-link)] hover:bg-[var(--chat-input)]';

export function ShareCard({ card, live, busy, onText }: Props) {
  const [copied, setCopied] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const waText = encodeURIComponent(`Mira el menú de ${card.shopName}: ${card.plainUrl}`);
  const needsPdfs = card.pdfs.some((p) => p.status === 'not_requested');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(card.plainUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <CardShell testId="share" title={`🔗 Compartir el menú de ${card.shopName}`} subtitle="Sin tokens ni datos privados.">
      <div className="space-y-1.5 px-3 py-2.5">
        <p className="break-all rounded-lg bg-[var(--chat-input)] px-2.5 py-1.5 text-[12px] text-[var(--chat-text)]" data-share-url>
          {card.plainUrl}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <CardButton onClick={() => void copy()}>{copied ? '✅ Copiado' : '📋 Copiar enlace'}</CardButton>
          <a href={`https://wa.me/?text=${waText}`} target="_blank" rel="noreferrer" className={linkClass}>
            💬 Enviar por WhatsApp
          </a>
          <a href={card.plainUrl} target="_blank" rel="noreferrer" className={linkClass}>
            Abrir menú ↗
          </a>
        </div>
      </div>

      <div className="flex items-center gap-3 border-t border-[var(--chat-card-border)] px-3 py-2.5" data-share-qr>
        {card.qrImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.qrImageUrl} alt={`QR del menú de ${card.shopName}`} className="h-24 w-24 shrink-0 rounded-md bg-white p-1" />
        ) : (
          <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md bg-[var(--chat-input)] text-center text-[10px] text-[var(--chat-text-muted)]">
            QR no disponible ahora
          </div>
        )}
        <div className="min-w-0 space-y-1">
          <p className="text-[12px] font-medium text-[var(--chat-text)]">QR para las mesas</p>
          <p className="text-[11px] text-[var(--chat-text-muted)]">Abre el menú y cuenta los escaneos.</p>
          {card.qrImageUrl ? (
            <a href={card.qrImageUrl} download={`qr-${card.shopName}.png`} target="_blank" rel="noreferrer" className={`inline-block ${linkClass}`}>
              ⬇️ Descargar PNG
            </a>
          ) : null}
        </div>
      </div>

      <ul className="divide-y divide-[var(--chat-card-border)] border-t border-[var(--chat-card-border)] px-3">
        {card.pdfs.map((p) => (
          <li key={p.kind} className="py-2" data-share-pdf={p.kind} data-status={p.status}>
            <p className="text-[12px] font-medium text-[var(--chat-text)]">📄 {p.label}</p>
            <p className="text-[11px] text-[var(--chat-text-muted)]">
              {p.status === 'failed'
                ? `No se pudo generar el ${p.kind === 'carta' ? 'PDF de la carta' : 'kit QR'}${
                    p.errorHint ? ` (${p.errorHint})` : ''
                  }. Usa Reintentar PDFs o pídelo otra vez.`
                : p.description}
            </p>
            {p.status === 'ready' && p.url ? (
              <div className="mt-1 flex flex-wrap gap-1.5">
                <CardButton onClick={() => setPreview(preview === p.url ? null : p.url)}>
                  {preview === p.url ? 'Ocultar vista previa' : '👁️ Vista previa'}
                </CardButton>
                <a href={p.url} target="_blank" rel="noreferrer" className={linkClass}>
                  Abrir ↗
                </a>
                <a href={p.url} download={p.fileName} className={linkClass}>
                  ⬇️ Descargar
                </a>
              </div>
            ) : null}
            {preview && preview === p.url ? (
              <iframe
                src={`${p.url}#toolbar=0&view=FitH`}
                title={`Vista previa · ${p.label}`}
                className="mt-1.5 h-72 w-full rounded-md border border-[var(--chat-card-border)] bg-white"
              />
            ) : null}
          </li>
        ))}
      </ul>

      {(() => {
        const hasFailed = card.pdfs.some((p) => p.status === 'failed');
        // Retry stays available even on older (non-live) cards so a later reply does not bury the only recovery path.
        const showRetry = (live && needsPdfs) || hasFailed;
        if (!showRetry) return null;
        return (
          <div className="border-t border-[var(--chat-card-border)] px-3 py-2">
            <CardButton primary disabled={busy} onClick={() => onText('PDF del menú')}>
              {hasFailed ? '🔄 Reintentar PDFs' : '📄 Generar PDFs'}
            </CardButton>
          </div>
        );
      })()}
      {card.productCount != null ? (
        <p className="border-t border-[var(--chat-card-border)] px-3 py-1.5 text-[11px] text-[var(--chat-text-muted)]">
          La carta incluye {card.productCount} producto(s).
        </p>
      ) : null}
    </CardShell>
  );
}
