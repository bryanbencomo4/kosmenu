'use client';

import type { AiCreditsCard as AiCreditsCardData } from '../../api/asistente-negocio/_lib/cards';
import { CardShell } from './ui';

export function AiCreditsCard({ card }: { card: AiCreditsCardData }) {
  return (
    <CardShell testId="ai_credits" title={`🤖 Créditos IA · ${card.shopName}`} subtitle="Se usan en fotos, descripciones y portadas con IA.">
      <div className="flex items-stretch gap-2 px-3 py-2.5">
        <div className="flex-1 rounded-lg bg-[var(--chat-input)] px-3 py-2">
          <p className="text-[11px] text-[var(--chat-text-muted)]">Saldo</p>
          <p className={`text-[22px] font-semibold leading-tight ${card.lowBalance ? 'text-amber-600' : 'text-[var(--chat-text)]'}`} data-ai-balance>
            {card.balance ?? '—'}
          </p>
          {card.lowBalance ? <p className="text-[10px] text-amber-600">Te quedan pocos créditos</p> : null}
        </div>
        <div className="flex-1 rounded-lg bg-[var(--chat-input)] px-3 py-2">
          <p className="text-[11px] text-[var(--chat-text-muted)]">Usados (histórico)</p>
          <p className="text-[22px] font-semibold leading-tight text-[var(--chat-text)]">{card.used ?? '—'}</p>
        </div>
      </div>
      <div className="border-t border-[var(--chat-card-border)] px-3 py-1.5">
        <p className="pt-1 text-[10px] uppercase tracking-wide text-[var(--chat-text-muted)]">Últimos movimientos</p>
        {card.history.length ? (
          <ul className="divide-y divide-[var(--chat-card-border)]">
            {card.history.map((h, i) => (
              <li key={i} className="flex items-start justify-between gap-2 py-1.5">
                <div className="min-w-0">
                  <p className="text-[12px] text-[var(--chat-text)]">{h.title}</p>
                  <p className="text-[10px] text-[var(--chat-text-muted)]">
                    {h.whenLabel}
                    {h.detail ? ` · ${h.detail}` : ''}
                  </p>
                </div>
                <span
                  className={`shrink-0 text-[12px] font-semibold ${h.isCredit ? 'text-emerald-600' : 'text-[var(--chat-text)]'}`}
                >
                  {h.amount == null ? '—' : `${h.amount > 0 ? '+' : ''}${h.amount}`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-1.5 text-[12px] text-[var(--chat-text-muted)]">Sin movimientos todavía.</p>
        )}
      </div>
      <p className="border-t border-[var(--chat-card-border)] px-3 py-1.5 text-[11px] text-[var(--chat-text-muted)]">
        La compra de paquetes todavía no está disponible; no se recargan créditos desde el chat.
      </p>
    </CardShell>
  );
}
