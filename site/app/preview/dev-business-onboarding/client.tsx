'use client';

import { useState } from 'react';

import { BusinessAuthCard } from '../../asistente-negocio/BusinessAuthCard';
import { BusinessSetupCard } from '../../asistente-negocio/onboarding/BusinessSetupCard';
import { MenuReadyCard } from '../../asistente-negocio/onboarding/MenuReadyCard';
import { MenuStarterCard } from '../../asistente-negocio/onboarding/MenuStarterCard';
import { chatThemeVars, type ChatThemeMode } from '../../v/[id]/_components/chat/chat-theme';

const shop = { comercioId: 'demo', nombre: 'Arepera La Esquina', slug: 'arepera-la-esquina' };

function Bubble({ children }: { children: string }) {
  return (
    <div className="relative max-w-[min(85%,22rem)] rounded-[7.5px] rounded-tl-none bg-[var(--chat-bubble-in)] px-2.5 py-1.5 text-[14.5px] leading-[1.4] text-[var(--chat-text)] shadow-sm">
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
          />
        </div>
      </div>
    </div>
  );
}
