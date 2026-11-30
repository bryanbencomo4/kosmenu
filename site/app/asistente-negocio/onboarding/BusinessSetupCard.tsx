'use client';

import { useState } from 'react';

import { publicSiteHost } from '../../_lib/public-site-config';
import {
  BUSINESS_TYPES,
  normalizeShopSlug,
  normalizeWhatsappE164,
  type BusinessType,
} from '../../api/asistente-negocio/onboarding/_lib/onboarding';
import {
  OnboardingCard,
  OnboardingChoice,
  OnboardingField,
  OnboardingNotice,
  OnboardingPrimaryButton,
} from './onboarding-ui';
import { freshAccessToken } from './menu-ai-client';

export type CreatedShop = { comercioId: string; nombre: string; slug: string | null };

const TYPE_LABELS: Record<BusinessType, string> = {
  Restaurante: '🍽️ Restaurante',
  'Comida rapida': '🍔 Comida rápida',
  Cafe: '☕ Café',
  Pizzeria: '🍕 Pizzería',
  Panaderia: '🥖 Panadería',
  Pollera: '🍗 Pollera',
  Reposteria: '🧁 Repostería',
  Heladeria: '🍦 Heladería',
  Bar: '🍹 Bar',
  Otros: '✨ Otro',
};

/** Step 2: register the business right in the chat (name, type, WhatsApp, city). */
export function BusinessSetupCard(props: {
  getToken: () => string | null;
  onCreated: (shop: CreatedShop) => void;
  /** Another menu for an account that already has a business (same account, own link and plan). */
  additional?: boolean;
}) {
  const [nombre, setNombre] = useState('');
  const [categoria, setCategoria] = useState<BusinessType>('Restaurante');
  const [whatsapp, setWhatsapp] = useState('');
  const [ciudad, setCiudad] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const slug = normalizeShopSlug(nombre);

  const submit = async () => {
    if (busy || done) return;
    setError(null);
    if (nombre.trim().length < 2) {
      setError('¿Cómo se llama tu negocio? Escríbelo tal como lo verán tus clientes.');
      return;
    }
    if (!normalizeWhatsappE164(whatsapp)) {
      setError('Escribe el WhatsApp donde recibirás los pedidos, ej. 0412 1234567 o +58 412 1234567.');
      return;
    }
    setBusy(true);
    try {
      const token = await freshAccessToken(props.getToken);
      if (!token) {
        setError('Tu sesión se cerró 🔐 Vuelve a entrar y seguimos.');
        return;
      }
      const res = await fetch('/api/asistente-negocio/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: 'create_business',
          nombre: nombre.trim(),
          categoria,
          whatsapp: whatsapp.trim(),
          ciudad: ciudad.trim() || undefined,
          ...(props.additional ? { additional: true } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        text?: string;
        comercioId?: string;
        nombre?: string;
        slug?: string | null;
      };
      if (!res.ok || !json.ok || !json.comercioId) {
        setError(json.text || 'No pude crear tu negocio ahora 😅 Intenta de nuevo en un momento.');
        return;
      }
      setDone(true);
      props.onCreated({ comercioId: json.comercioId, nombre: json.nombre || nombre.trim(), slug: json.slug ?? null });
    } catch {
      setError('Se me fue la red un segundo 😅 Intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <OnboardingCard
      step={2}
      stepLabel={props.additional ? 'Nuevo negocio' : undefined}
      icon="🏪"
      title={props.additional ? 'Registra otro negocio' : 'Registra tu negocio'}
      subtitle={
        props.additional
          ? 'Queda en tu misma cuenta, con su propio enlace y su propio plan.'
          : 'Así te encontrarán tus clientes. Puedes cambiarlo cuando quieras.'
      }
      dataAttr="business-setup-card"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        {error ? <OnboardingNotice tone="error">{error}</OnboardingNotice> : null}
        <OnboardingField
          label="Nombre del negocio"
          placeholder="Ej. Arepera La Esquina"
          autoComplete="organization"
          maxLength={80}
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          disabled={done}
          hint={slug.length >= 3 ? `Tu menú: ${publicSiteHost}/v/${slug}` : undefined}
          data-testid="business-setup-name"
        />
        <span className="mb-1 block text-[12.5px] font-medium text-[var(--chat-text-muted)]">¿Qué vendes?</span>
        <div className="mb-3 flex flex-wrap gap-1.5">
          {BUSINESS_TYPES.map((t) => (
            <OnboardingChoice key={t} selected={categoria === t} onClick={() => setCategoria(t)} disabled={done}>
              {TYPE_LABELS[t]}
            </OnboardingChoice>
          ))}
        </div>
        <OnboardingField
          label="WhatsApp para pedidos"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="0412 1234567"
          value={whatsapp}
          onChange={(e) => setWhatsapp(e.target.value)}
          disabled={done}
          hint={
            props.additional
              ? 'Aquí llegarán los pedidos de este negocio: puede ser el mismo número que ya usas u otro.'
              : 'Aquí te llegarán los pedidos de tus clientes.'
          }
          data-testid="business-setup-whatsapp"
        />
        <OnboardingField
          label="Ciudad o zona (opcional)"
          placeholder="Ej. Maracaibo, 5 de Julio"
          autoComplete="address-level2"
          maxLength={160}
          value={ciudad}
          onChange={(e) => setCiudad(e.target.value)}
          disabled={done}
          data-testid="business-setup-city"
        />
        <OnboardingPrimaryButton type="submit" busy={busy} disabled={done} data-testid="business-setup-submit">
          {done ? '✓ Negocio creado' : props.additional ? 'Crear este negocio' : 'Crear mi negocio'}
        </OnboardingPrimaryButton>
      </form>
    </OnboardingCard>
  );
}
