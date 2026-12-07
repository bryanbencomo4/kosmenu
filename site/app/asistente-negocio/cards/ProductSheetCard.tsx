'use client';

import type { ProductSheetCard as ProductSheetCardData } from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell, StatusPill, money } from './ui';

type Props = {
  card: ProductSheetCardData;
  live: boolean;
  busy: boolean;
  onText: (text: string) => void;
};

export function ProductSheetCard({ card, live, busy, onText }: Props) {
  const disabled = !live || busy;
  const desc = (card.description || '').trim();
  const showSizes = card.sizes.length > 0;

  return (
    <CardShell
      testId="product_sheet"
      title={card.productName}
      subtitle={`${card.shopName}${card.categoryName ? ` · ${card.categoryName}` : ''}`}
      footer={
        <>
          <CardButton
            disabled={disabled}
            onClick={() => onText(`Cambiar precio de ${card.productName}`)}
          >
            Cambiar precio
          </CardButton>
          {card.available === false ? (
            <CardButton
              disabled={disabled}
              onClick={() => onText(`Marca ${card.productName} como disponible`)}
            >
              Marcar disponible
            </CardButton>
          ) : (
            <CardButton
              disabled={disabled}
              onClick={() => onText(`Agota ${card.productName}`)}
            >
              Agotar
            </CardButton>
          )}
          <CardButton disabled={disabled} onClick={() => onText(`Ficha de ${card.productName}`)}>
            Ver ficha
          </CardButton>
        </>
      }
    >
      <div className="flex gap-3 px-3 py-2.5">
        {card.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={card.imageUrl}
            alt=""
            className="h-16 w-16 shrink-0 rounded-lg object-cover bg-[var(--chat-input)]"
          />
        ) : (
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-[var(--chat-input)] text-[11px] text-[var(--chat-text-muted)]">
            Sin foto
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusPill
              on={card.available !== false}
              onLabel="Disponible"
              offLabel="Agotado"
            />
            {card.highlightedSize ? (
              <span className="rounded-full bg-[var(--chat-input)] px-2 py-0.5 text-[10px] text-[var(--chat-text-muted)]">
                {card.highlightedSize}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-[18px] font-semibold leading-tight text-[var(--chat-text)]" data-product-sheet-price>
            {showSizes && card.highlightedSize
              ? money(
                  card.sizes.find((s) =>
                    new RegExp(card.highlightedSize!, 'i').test(s.label),
                  )?.price ?? card.basePrice,
                  card.currency,
                )
              : money(card.basePrice, card.currency)}
            {showSizes && !card.highlightedSize ? (
              <span className="ml-1 text-[11px] font-normal text-[var(--chat-text-muted)]">desde</span>
            ) : null}
          </p>
          {desc ? (
            <p className="mt-1 line-clamp-3 text-[12px] text-[var(--chat-text-muted)]">{desc}</p>
          ) : (
            <p className="mt-1 text-[12px] italic text-[var(--chat-text-muted)]">Sin descripción</p>
          )}
        </div>
      </div>
      {showSizes ? (
        <div className="border-t border-[var(--chat-card-border)] px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-[var(--chat-text-muted)]">Tamaños</p>
          <ul className="mt-1 space-y-0.5">
            {card.sizes.map((s) => {
              const hi =
                card.highlightedSize &&
                new RegExp(card.highlightedSize, 'i').test(s.label);
              return (
                <li
                  key={s.label}
                  className={`flex items-center justify-between gap-2 text-[12px] ${
                    hi ? 'font-semibold text-[var(--chat-text)]' : 'text-[var(--chat-text)]'
                  }`}
                >
                  <span>{s.label}</span>
                  <span>{money(s.price, card.currency)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </CardShell>
  );
}
