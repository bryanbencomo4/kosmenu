'use client';

import type { BusinessCard, BusinessCardAction } from '../../api/asistente-negocio/_lib/cards';
import { AiCreditsCard } from './AiCreditsCard';
import { DeliveryCard } from './DeliveryCard';
import { HoursCard } from './HoursCard';
import { KioskCard } from './KioskCard';
import { NotificationsCard } from './NotificationsCard';
import { OrderDetailCard } from './OrderDetailCard';
import { PromosCard } from './PromosCard';
import { ShareCard } from './ShareCard';
import { StaffCard } from './StaffCard';
import { ProductFormCard } from './ProductFormCard';
import { ProductSheetCard } from './ProductSheetCard';

type Props = {
  card: BusinessCard;
  /** Only the newest card in the thread is interactive. */
  live: boolean;
  busy: boolean;
  /** Sends a normal chat message (read actions, shortcuts). */
  onText: (text: string) => void;
  /** Structured submit (validated server-side, ends in a confirm card). */
  onAction: (label: string, action: BusinessCardAction) => void;
};

export function BusinessCardView({ card, live, busy, onText, onAction }: Props) {
  switch (card.type) {
    case 'product_form':
      return <ProductFormCard card={card} live={live} busy={busy} onAction={onAction} />;
    case 'product_sheet':
      return <ProductSheetCard card={card} live={live} busy={busy} onText={onText} />;
    case 'hours':
      return <HoursCard card={card} live={live} busy={busy} onAction={onAction} />;
    case 'delivery':
      return <DeliveryCard card={card} live={live} busy={busy} onAction={onAction} />;
    case 'order_detail':
      return <OrderDetailCard card={card} live={live} busy={busy} onAction={onAction} />;
    case 'promos':
      return <PromosCard card={card} live={live} busy={busy} onAction={onAction} />;
    case 'kiosk':
      return <KioskCard card={card} live={live} busy={busy} onAction={onAction} />;
    case 'staff':
      return <StaffCard card={card} live={live} busy={busy} onAction={onAction} />;
    case 'share':
      return <ShareCard card={card} live={live} busy={busy} onText={onText} />;
    case 'ai_credits':
      return <AiCreditsCard card={card} />;
    case 'notifications':
      return <NotificationsCard card={card} live={live} busy={busy} onText={onText} />;
    default:
      return null;
  }
}
