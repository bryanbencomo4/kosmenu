'use client';

import { useState } from 'react';

import { PLATFORM_PLANS } from '../../api/wa-master/_lib/knowledge/platform';
import { marketingWhatsappDigits, publicSiteUrl } from '../../_lib/public-site-config';
import type { CreatedShop } from './BusinessSetupCard';
import type { MenuBuildResult } from './MenuStarterCard';
import { OnboardingCard, OnboardingLinkButton, OnboardingNotice, OnboardingPrimaryButton } from './onboarding-ui';

export function publicMenuUrl(slug: string | null): string | null {
  if (!slug) return null;
  return `${publicSiteUrl.replace(/\/$/, '')}/v/${encodeURIComponent(slug)}`;
}

export function activatePlanHref(shop: CreatedShop): string {
  const text = `Hola 👋 Acabo de crear mi menú en elmenuxfa.com y quiero activar mi plan.\nNegocio: ${shop.nombre}${
    shop.slug ? `\nEnlace: ${publicMenuUrl(shop.slug)}` : ''
  }`;
  return `https://wa.me/${marketingWhatsappDigits}?text=${encodeURIComponent(text)}`;
}

/** Step 4: the menu exists; show the link, how to go live and what to do next. */
export function MenuReadyCard(props: {
  shop: CreatedShop;
  result: MenuBuildResult | null;
  onSeeMenu: () => void;
  onAddProduct: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const url = publicMenuUrl(props.shop.slug);
  const p = PLATFORM_PLANS;
  const summary = props.result
    ? `${props.result.createdCategories} ${props.result.createdCategories === 1 ? 'categoría' : 'categorías'} y ${props.result.createdProducts} ${props.result.createdProducts === 1 ? 'producto' : 'productos'} listos.`
    : 'Tu negocio ya está creado.';

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked: the link stays visible to copy by hand */
    }
  };

  return (
    <OnboardingCard step={4} icon="🎉" title={`¡${props.shop.nombre} ya tiene menú!`} subtitle={summary} dataAttr="business-menu-ready">
      {url ? (
        <div className="mb-2.5 flex items-center gap-2 rounded-lg bg-[var(--chat-composer)] py-1.5 pl-3 pr-1.5">
          <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--chat-link)]" data-testid="menu-ready-url">
            {url.replace(/^https?:\/\//, '')}
          </span>
          <button
            type="button"
            onClick={() => void copy()}
            className="shrink-0 rounded-full bg-[var(--chat-card)] px-3 py-1 text-[12.5px] font-medium text-[var(--chat-send)] shadow-[0_1px_2px_rgba(0,0,0,0.1)]"
          >
            {copied ? '✓ Copiado' : 'Copiar'}
          </button>
        </div>
      ) : null}
      <OnboardingNotice tone="info">
        Tus clientes lo verán en cuanto actives tu plan: ${p.platformMonthlyUsd}/mes o ${p.platformYearlyUsd}/año
        (pagas en bolívares a tasa BCV).
      </OnboardingNotice>
      <OnboardingPrimaryButton onClick={props.onSeeMenu} data-testid="menu-ready-see">
        👀 Ver mi menú aquí
      </OnboardingPrimaryButton>
      <div className="-mx-3 -mb-3 mt-3">
        <a
          href={activatePlanHref(props.shop)}
          target="_blank"
          rel="noreferrer"
          className="flex min-h-[42px] w-full items-center justify-center gap-1.5 border-t border-[var(--chat-card-border)] text-[14px] font-medium text-[var(--chat-send)] active:bg-[var(--chat-composer)]"
          data-testid="menu-ready-activate"
        >
          💳 Activar mi plan
        </a>
        <OnboardingLinkButton onClick={props.onAddProduct}>➕ Agregar otro plato</OnboardingLinkButton>
      </div>
    </OnboardingCard>
  );
}
