'use client';

import { useState } from 'react';

import { BusinessAuthCard } from '../../asistente-negocio/BusinessAuthCard';
import { BusinessSetupCard } from '../../asistente-negocio/onboarding/BusinessSetupCard';
import { MenuReadyCard } from '../../asistente-negocio/onboarding/MenuReadyCard';
import { MenuStarterCard } from '../../asistente-negocio/onboarding/MenuStarterCard';
import { PlanPaymentCard } from '../../asistente-negocio/onboarding/PlanPaymentCard';
import type { PlanCheckout } from '../../asistente-negocio/onboarding/plan-payment-client';
import { chatThemeVars, type ChatThemeMode } from '../../v/[id]/_components/chat/chat-theme';

const shop = { comercioId: 'demo', nombre: 'Arepera La Esquina', slug: 'arepera-la-esquina' };

const previewCheckout: PlanCheckout = {
  plans: [
    { code: 'menu_monthly', name: 'Menú Digital Mensual', priceUsd: 10, interval: 'month' },
    { code: 'menu_yearly', name: 'Menú Digital Anual', priceUsd: 90, interval: 'year' },
  ],
  methods: [
    {
      code: 'pago_movil',
      name: 'Pago Móvil',
      tagline: 'Paga desde tu banco de Venezuela. Revisamos tu comprobante.',
      verification: 'manual',
      kind: 'bank_transfer',
      isActive: true,
      sortOrder: 30,
      localCurrency: 'VES',
      instructions: 'Transfiere el monto exacto en bolívares (tasa BCV del día).',
      accountFields: [
        { label: 'Banco', value: '0102 - Banco de Venezuela', copyable: true },
        { label: 'Teléfono', value: '0414-0000000', copyable: true },
        { label: 'Cédula / RIF', value: 'V-12345678', copyable: true },
      ],
      requiresReference: true,
      requiresReceipt: true,
      requiresAdvisorCode: false,
      reviewSlaMinutes: 30,
    },
    {
      code: 'gift_card',
      name: 'Tarjeta de regalo',
      tagline: 'Canjea el código de tu tarjeta.',
      verification: 'automatic',
      kind: 'gift_card',
      isActive: true,
      sortOrder: 90,
      localCurrency: null,
      instructions: null,
      accountFields: [],
      requiresReference: false,
      requiresReceipt: false,
      requiresAdvisorCode: false,
      reviewSlaMinutes: 0,
    },
  ],
  bcvRate: 52.35,
  pending: null,
  latest: null,
  active: false,
};

function Bubble({ children }: { children: string }) {
  return (
    <div className="relative w-fit max-w-[min(75%,19.5rem)] rounded-[16px] rounded-tl-none bg-[var(--chat-bubble-in)] px-2.5 py-1.5 text-[14.5px] leading-[1.4] text-[var(--chat-text)] shadow-sm">
      {children}
    </div>
  );
}

/** Dev-only visual check of the in-chat onboarding cards (no network calls on render). */
export function DevBusinessOnboardingClient() {
  const [theme, setTheme] = useState<ChatThemeMode>('light');
  return (
    <div style={chatThemeVars(theme)} className="min-h-[100dvh] bg-[var(--chat-bg)] px-3 py-4">
      <button
        type="button"
        className="mb-3 rounded-full bg-[var(--chat-card)] px-3 py-1 text-[12px] text-[var(--chat-text)]"
        onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        data-dev-theme-toggle
      >
        Tema: {theme}
      </button>
      <div className="mx-auto flex max-w-[420px] flex-col items-start gap-5">
        <div className="flex w-full flex-col items-start">
          <Bubble>¡Hola! 👋 Crea tu cuenta o entra aquí abajo y arrancamos ✨</Bubble>
          <BusinessAuthCard onAuthed={() => {}} />
        </div>
        <div className="flex w-full flex-col items-start">
          <Bubble>¡Bienvenido! 🎉 Ahora registremos tu negocio.</Bubble>
          <BusinessSetupCard getToken={() => null} onCreated={() => {}} />
        </div>
        <div className="flex w-full flex-col items-start">
          <Bubble>¡Listo! Ahora lo mejor: tu menú 📋</Bubble>
          <MenuStarterCard shop={shop} getToken={() => null} onDone={() => {}} onLater={() => {}} />
        </div>
        <div className="flex w-full flex-col items-start">
          <Bubble>¡Tu menú quedó armado! ✨</Bubble>
          <MenuReadyCard
            shop={shop}
            result={{ createdCategories: 4, createdProducts: 23, catalogName: 'Menu principal' }}
            onSeeMenu={() => {}}
            onAddProduct={() => {}}
            onActivatePlan={() => {}}
          />
        </div>
        <div className="flex w-full flex-col items-start">
          <Bubble>Elige tu plan y paga aquí mismo 💳</Bubble>
          <PlanPaymentCard shop={shop} getToken={() => null} onActive={() => {}} previewCheckout={previewCheckout} />
        </div>
      </div>
    </div>
  );
}
