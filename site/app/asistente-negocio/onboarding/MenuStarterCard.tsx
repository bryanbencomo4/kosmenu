'use client';

import { useEffect, useRef, useState } from 'react';

import type { CreatedShop } from './BusinessSetupCard';
import { freshAccessToken, runMenuAi } from './menu-ai-client';
import { prepareMenuPhoto } from './prepare-menu-photo';
import {
  OnboardingCard,
  OnboardingLinkButton,
  OnboardingNotice,
  OnboardingPrimaryButton,
} from './onboarding-ui';

export type MenuBuildResult = { createdCategories: number; createdProducts: number; catalogName: string };

const MAX_TEXT = 2800;
const TEXT_EXAMPLE = 'Arepa reina pepiada $3.5\nArepa de carne mechada $4\nCachapa con queso $5\nJugo natural $1.5';
const PHOTO_STAGES = ['Subiendo tu foto…', 'Leyendo tu carta con IA…', 'Ordenando categorías…', 'Creando tus productos…', 'Casi listo…'];
const TEXT_STAGES = ['Leyendo tus platos…', 'Ordenando categorías…', 'Creando tus productos…', 'Casi listo…'];

/** Step 3: build the first menu from a photo of the printed menu or a typed list. */
export function MenuStarterCard(props: {
  shop: CreatedShop;
  getToken: () => string | null;
  onDone: (result: MenuBuildResult) => void;
  onLater: () => void;
}) {
  const [tab, setTab] = useState<'photo' | 'text'>('photo');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!busy) return;
    setStage(0);
    const t = window.setInterval(() => setStage((s) => s + 1), 7000);
    return () => window.clearInterval(t);
  }, [busy]);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setError(null);
    setFile(f);
    setPreview(f.type.startsWith('image/') ? URL.createObjectURL(f) : null);
  };

  const run = async () => {
    if (busy || done) return;
    setError(null);
    if (tab === 'photo' && !file) {
      setError('Elige una foto de tu carta (o tómala ahora) 📷');
      return;
    }
    if (tab === 'text' && text.trim().length < 3) {
      setError('Escribe al menos un plato con su precio ✍️');
      return;
    }
    setBusy(true);
    try {
      const token = await freshAccessToken(props.getToken);
      if (!token) {
        setError('Tu sesión se cerró 🔐 Vuelve a entrar y seguimos.');
        return;
      }
      let init: RequestInit;
      if (tab === 'photo') {
        let ready: File;
        try {
          ready = await prepareMenuPhoto(file!);
        } catch (e) {
          setError(e instanceof Error ? e.message : 'No pude abrir esa foto. Prueba con otra.');
          return;
        }
        const fd = new FormData();
        fd.append('comercioId', props.shop.comercioId);
        fd.append('file', ready);
        init = { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd };
      } else {
        init = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ action: 'menu_prepare', comercioId: props.shop.comercioId }),
        };
      }
      const prepRes = await fetch('/api/asistente-negocio/onboarding', init);
      const prep = (await prepRes.json().catch(() => ({}))) as { ok?: boolean; text?: string; imageUrl?: string; catalogName?: string };
      if (!prepRes.ok || !prep.ok) {
        setError(prep.text || 'No pude preparar tu menú 😅 Intenta de nuevo.');
        return;
      }
      const json = await runMenuAi({
        token,
        comercioId: props.shop.comercioId,
        catalogName: prep.catalogName || 'Menu principal',
        imageUrl: tab === 'photo' ? prep.imageUrl : undefined,
        text: tab === 'text' ? text.trim() : undefined,
      });
      if (json.ok === false) {
        setError(json.text);
        return;
      }
      if (!json.createdProducts) {
        setError(
          tab === 'photo'
            ? 'No encontré platos en esa foto 🧐 Prueba con una más nítida, de frente y con buena luz, o escribe tus platos.'
            : 'No encontré platos en el texto 🧐 Escribe un plato por línea con su precio, ej. "Arepa reina $3.5".',
        );
        return;
      }
      setDone(true);
      props.onDone({
        createdCategories: json.createdCategories || 0,
        createdProducts: json.createdProducts || 0,
        catalogName: json.catalogName || 'Menú principal',
      });
    } catch {
      setError('Se me fue la red un segundo 😅 Intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const stages = tab === 'photo' ? PHOTO_STAGES : TEXT_STAGES;

  return (
    <OnboardingCard
      step={3}
      icon="📋"
      title="Armemos tu menú"
      subtitle="Mándame una foto de tu carta y la IA crea tus categorías, platos y precios. También puedes escribirlos."
      dataAttr="business-menu-starter"
    >
      <div className="mb-3 grid grid-cols-2 rounded-full border border-[var(--chat-card-border)] p-1" role="tablist">
        {(['photo', 'text'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            disabled={busy || done}
            onClick={() => {
              setTab(t);
              setError(null);
            }}
            className={`min-h-[34px] rounded-full text-[13.5px] font-medium transition ${
              tab === t ? 'bg-[color-mix(in_srgb,var(--chat-send)_18%,transparent)] font-semibold text-[var(--chat-text)]' : 'text-[var(--chat-text-muted)]'
            }`}
          >
            {t === 'photo' ? '📷 Foto de la carta' : '✍️ Escribir platos'}
          </button>
        ))}
      </div>

      {error ? <OnboardingNotice tone="error">{error}</OnboardingNotice> : null}

      {busy ? (
        <div className="mb-3 rounded-lg bg-[var(--chat-composer)] px-3 py-3" role="status" aria-live="polite">
          <p className="text-[13.5px] font-medium text-[var(--chat-text)]">{stages[Math.min(stage, stages.length - 1)]}</p>
          <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-[var(--chat-card-border)]">
            <div className="chat-onboarding-progress h-full w-1/3 rounded-full bg-[var(--chat-send)]" />
          </div>
          <p className="mt-2 text-[11.5px] text-[var(--chat-text-muted)]">Suele tardar menos de un minuto. No cierres el chat.</p>
        </div>
      ) : tab === 'photo' ? (
        <div className="mb-3">
          {file ? (
            <div className="mb-2 flex items-center gap-2.5 rounded-lg bg-[var(--chat-composer)] p-2">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="Tu carta" className="h-14 w-14 shrink-0 rounded-md object-cover" />
              ) : (
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md bg-[var(--chat-card)] text-xl">📄</span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-[var(--chat-text)]">{file.name || 'Foto de la carta'}</p>
                <button
                  type="button"
                  className="text-[12.5px] font-medium text-[var(--chat-send)]"
                  onClick={() => galleryRef.current?.click()}
                  disabled={done}
                >
                  Cambiar foto
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => cameraRef.current?.click()}
                className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--chat-send)] bg-[color-mix(in_srgb,var(--chat-send)_8%,transparent)] text-[13px] font-medium text-[var(--chat-text)]"
                data-testid="menu-starter-camera"
              >
                <span className="text-[20px]" aria-hidden>📸</span>
                Tomar foto
              </button>
              <button
                type="button"
                onClick={() => galleryRef.current?.click()}
                className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--chat-card-border)] bg-[var(--chat-composer)] text-[13px] font-medium text-[var(--chat-text)]"
                data-testid="menu-starter-gallery"
              >
                <span className="text-[20px]" aria-hidden>🖼️</span>
                Galería
              </button>
            </div>
          )}
          <p className="mt-2 text-[11.5px] text-[var(--chat-text-muted)]">Tip: de frente, con buena luz y que se lean los precios.</p>
        </div>
      ) : (
        <label className="mb-3 block">
          <span className="flex rounded-lg border border-[var(--chat-card-border)] bg-[var(--chat-composer)] focus-within:border-[var(--chat-send)]">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, MAX_TEXT))}
              rows={5}
              placeholder={TEXT_EXAMPLE}
              className="w-full resize-none bg-transparent px-3 py-2 text-[14.5px] leading-snug text-[var(--chat-text)] outline-none placeholder:text-[var(--chat-text-muted)]"
              data-testid="menu-starter-text"
            />
          </span>
          <span className="mt-1 flex justify-between text-[11.5px] text-[var(--chat-text-muted)]">
            <span>Un plato por línea, con su precio.</span>
            <span>
              {text.length}/{MAX_TEXT}
            </span>
          </span>
        </label>
      )}

      <OnboardingPrimaryButton busy={busy} disabled={done} onClick={() => void run()} data-testid="menu-starter-submit">
        {done ? '✓ Menú creado' : busy ? 'Armando tu menú…' : 'Armar mi menú con IA'}
      </OnboardingPrimaryButton>
      <div className="-mx-3 -mb-3 mt-3">
        <OnboardingLinkButton disabled={busy || done} onClick={props.onLater}>
          Prefiero agregar los platos uno por uno
        </OnboardingLinkButton>
      </div>

      <input
        ref={galleryRef}
        type="file"
        accept="image/*,application/pdf"
        className="hidden"
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = '';
        }}
      />
    </OnboardingCard>
  );
}
