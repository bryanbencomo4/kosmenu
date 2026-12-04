'use client';

import { useEffect, useRef, useState } from 'react';

import type { CreatedShop } from './BusinessSetupCard';
import { freshAccessToken, runMenuAi } from './menu-ai-client';
import { buildMenuFromPhotos, MENU_PHOTOS_MAX, type MenuBatchProgress } from './menu-batch';
import { prepareMenuPhoto } from './prepare-menu-photo';
import {
  OnboardingCard,
  OnboardingLinkButton,
  OnboardingNotice,
  OnboardingPrimaryButton,
} from './onboarding-ui';

export type MenuBuildResult = {
  createdCategories: number;
  createdProducts: number;
  catalogName: string;
  /** Extra line for the chat when some photos were skipped or the run stopped early. */
  note?: string;
};

const MAX_TEXT = 2800;
const TEXT_EXAMPLE = 'Arepa reina pepiada $3.5\nArepa de carne mechada $4\nCachapa con queso $5\nJugo natural $1.5';
const TEXT_STAGES = ['Leyendo tus platos…', 'Ordenando categorías…', 'Creando tus productos…', 'Casi listo…'];

function photoStage(p: MenuBatchProgress | null): string {
  if (!p) return 'Preparando tus fotos…';
  const of = p.total > 1 ? ` (${p.index} de ${p.total})` : '';
  if (p.phase === 'upload') return `Subiendo tu foto${of}…`;
  if (p.phase === 'read') return `Leyendo la carta con IA${of}…`;
  return `Ordenando categorías y precios${of}…`;
}

function photoNote(emptyPhotos: number[], failedPhotos: number[], stoppedText?: string): string | undefined {
  const parts: string[] = [];
  if (emptyPhotos.length) {
    parts.push(
      emptyPhotos.length === 1
        ? `En la foto ${emptyPhotos[0]} no encontré platos.`
        : `En las fotos ${emptyPhotos.join(', ')} no encontré platos.`,
    );
  }
  if (failedPhotos.length) {
    parts.push(
      failedPhotos.length === 1
        ? `La foto ${failedPhotos[0]} no se pudo leer; mándala de nuevo cuando quieras.`
        : `Las fotos ${failedPhotos.join(', ')} no se pudieron leer; mándalas de nuevo cuando quieras.`,
    );
  }
  if (stoppedText) parts.push(stoppedText);
  return parts.length ? parts.join(' ') : undefined;
}

/** Step 3: build the first menu from photos of the printed menu (one or several) or a typed list. */
export function MenuStarterCard(props: {
  shop: CreatedShop;
  getToken: () => string | null;
  onDone: (result: MenuBuildResult) => void;
  onLater: () => void;
}) {
  const [tab, setTab] = useState<'photo' | 'text'>('photo');
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<Array<string | null>>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(0);
  const [progress, setProgress] = useState<MenuBatchProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const previewsRef = useRef<Array<string | null>>([]);
  previewsRef.current = previews;

  useEffect(() => {
    if (!busy) return;
    setStage(0);
    const t = window.setInterval(() => setStage((s) => s + 1), 7000);
    return () => window.clearInterval(t);
  }, [busy]);

  useEffect(
    () => () => {
      for (const url of previewsRef.current) if (url) URL.revokeObjectURL(url);
    },
    [],
  );

  const addFiles = (list: FileList | null) => {
    const picked = Array.from(list ?? []).filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf');
    if (!picked.length) return;
    setError(null);
    const room = MENU_PHOTOS_MAX - files.length;
    if (picked.length > room) setError(`Puedo leer hasta ${MENU_PHOTOS_MAX} fotos a la vez 📷 Armamos estas y luego sigues con las demás.`);
    const take = picked.slice(0, Math.max(0, room));
    setFiles((cur) => [...cur, ...take]);
    setPreviews((cur) => [...cur, ...take.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : null))]);
  };

  const removeFile = (i: number) => {
    const url = previews[i];
    if (url) URL.revokeObjectURL(url);
    setFiles((cur) => cur.filter((_, k) => k !== i));
    setPreviews((cur) => cur.filter((_, k) => k !== i));
    setError(null);
  };

  const finish = (r: MenuBuildResult) => {
    setDone(true);
    props.onDone(r);
  };

  const run = async () => {
    if (busy || done) return;
    setError(null);
    if (tab === 'photo' && !files.length) {
      setError('Elige las fotos de tu carta (o tómalas ahora) 📷');
      return;
    }
    if (tab === 'text' && text.trim().length < 3) {
      setError('Escribe al menos un plato con su precio ✍️');
      return;
    }
    setBusy(true);
    setProgress(null);
    try {
      const token = await freshAccessToken(props.getToken);
      if (!token) {
        setError('Tu sesión se cerró 🔐 Vuelve a entrar y seguimos.');
        return;
      }
      if (tab === 'photo') {
        const out = await buildMenuFromPhotos({
          files,
          comercioId: props.shop.comercioId,
          token,
          prepare: prepareMenuPhoto,
          onProgress: setProgress,
        });
        if (out.ok === false) {
          setError(out.text);
          return;
        }
        finish({
          createdCategories: out.categories,
          createdProducts: out.products,
          catalogName: out.catalogName,
          note: photoNote(out.emptyPhotos, out.failedPhotos, out.stoppedText),
        });
        return;
      }

      const prepRes = await fetch('/api/asistente-negocio/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'menu_prepare', comercioId: props.shop.comercioId }),
      });
      const prep = (await prepRes.json().catch(() => ({}))) as { ok?: boolean; text?: string; catalogName?: string };
      if (!prepRes.ok || !prep.ok) {
        setError(prep.text || 'No pude preparar tu menú 😅 Intenta de nuevo.');
        return;
      }
      const json = await runMenuAi({
        token,
        comercioId: props.shop.comercioId,
        catalogName: prep.catalogName || 'Menu principal',
        text: text.trim(),
      });
      if (json.ok === false) {
        setError(json.text);
        return;
      }
      if (!json.createdProducts) {
        setError('No encontré platos en el texto 🧐 Escribe un plato por línea con su precio, ej. "Arepa reina $3.5".');
        return;
      }
      finish({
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

  const stageText =
    tab === 'photo' ? photoStage(progress) : TEXT_STAGES[Math.min(stage, TEXT_STAGES.length - 1)]!;
  const barPct = progress && progress.total > 0 ? Math.round(((progress.index - 1) / progress.total) * 100) : 0;
  const canAddMore = files.length < MENU_PHOTOS_MAX && !done;

  return (
    <OnboardingCard
      step={3}
      icon="📋"
      title="Armemos tu menú"
      subtitle="Mándame las fotos de tu carta (puedes enviar varias) y la IA crea tus categorías, platos y precios. También puedes escribirlos."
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
            {t === 'photo' ? '📷 Fotos de la carta' : '✍️ Escribir platos'}
          </button>
        ))}
      </div>

      {error ? <OnboardingNotice tone="error">{error}</OnboardingNotice> : null}

      {busy ? (
        <div className="mb-3 rounded-lg bg-[var(--chat-composer)] px-3 py-3" role="status" aria-live="polite">
          <p className="text-[13.5px] font-medium text-[var(--chat-text)]">{stageText}</p>
          <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-[var(--chat-card-border)]">
            {tab === 'photo' && progress && progress.total > 1 ? (
              <div
                className="h-full rounded-full bg-[var(--chat-send)] transition-[width] duration-500"
                style={{ width: `${Math.max(8, barPct)}%` }}
              />
            ) : (
              <div className="chat-onboarding-progress h-full w-1/3 rounded-full bg-[var(--chat-send)]" />
            )}
          </div>
          <p className="mt-2 text-[11.5px] text-[var(--chat-text-muted)]">
            {tab === 'photo' && files.length > 1
              ? 'Leo una foto a la vez para no perder ningún precio. Puede tardar un par de minutos; no cierres el chat.'
              : 'Suele tardar menos de un minuto. No cierres el chat.'}
          </p>
        </div>
      ) : tab === 'photo' ? (
        <div className="mb-3">
          {files.length ? (
            <div className="mb-2 rounded-lg bg-[var(--chat-composer)] p-2">
              <div className="grid grid-cols-4 gap-2" data-testid="menu-starter-thumbs">
                {files.map((f, i) => (
                  <div key={`${f.name}-${i}`} className="relative aspect-square overflow-hidden rounded-md bg-[var(--chat-card)]">
                    {previews[i] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={previews[i]!} alt={`Foto ${i + 1} de tu carta`} className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-xl">📄</span>
                    )}
                    {!done ? (
                      <button
                        type="button"
                        aria-label={`Quitar foto ${i + 1}`}
                        onClick={() => removeFile(i)}
                        className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-[12px] leading-none text-white"
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                ))}
                {canAddMore ? (
                  <button
                    type="button"
                    onClick={() => galleryRef.current?.click()}
                    aria-label="Agregar otra foto"
                    className="flex aspect-square items-center justify-center rounded-md border border-dashed border-[var(--chat-send)] text-[22px] text-[var(--chat-send)]"
                    data-testid="menu-starter-add-more"
                  >
                    +
                  </button>
                ) : null}
              </div>
              <p className="mt-2 text-[12px] text-[var(--chat-text-muted)]">
                {files.length === 1 ? '1 foto lista.' : `${files.length} fotos listas.`} Toca + para sumar más (menú, cajas, combos…).
              </p>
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
                Galería (varias)
              </button>
            </div>
          )}
          <p className="mt-2 text-[11.5px] text-[var(--chat-text-muted)]">Tip: de frente, con buena luz y que se lean los precios. Sirven la carta, fotos de productos con su precio o un PDF.</p>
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
        {done ? '✓ Menú creado' : busy ? 'Armando tu menú…' : tab === 'photo' && files.length > 1 ? `Armar mi menú con ${files.length} fotos` : 'Armar mi menú con IA'}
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
        multiple
        className="hidden"
        onChange={(e) => {
          addFiles(e.target.files);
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
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </OnboardingCard>
  );
}
