'use client';

import { runMenuAi } from './menu-ai-client';

export const MENU_PHOTOS_MAX = 8;

export type MenuBatchProgress = {
  /** 1-based position of the photo being handled. */
  index: number;
  total: number;
  phase: 'upload' | 'read' | 'tidy';
};

export type MenuBatchResult =
  | {
      ok: true;
      categories: number;
      products: number;
      catalogName: string;
      /** Photos in which the AI found no dishes (1-based). */
      emptyPhotos: number[];
      /** Photos that failed and were skipped (1-based). */
      failedPhotos: number[];
      /** Set when the run stopped early (credits, limit, session) after some photos were already read. */
      stoppedText?: string;
    }
  | { ok: false; text: string };

type ApiReply = {
  ok?: boolean;
  text?: string;
  imageUrl?: string;
  catalogName?: string;
  categoryIds?: string[];
  batchIds?: string[];
  categories?: number;
  products?: number;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api(token: string, init: { json?: unknown; form?: FormData }): Promise<{ status: number; data: ApiReply }> {
  const res = await fetch('/api/asistente-negocio/onboarding', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.json ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.form ?? JSON.stringify(init.json),
  });
  const data = (await res.json().catch(() => ({}))) as ApiReply;
  return { status: res.status, data };
}

/** A failure that will not get better by trying the next photo. */
function isFatal(text: string): boolean {
  return /créditos|límite de IA|sesión venció/i.test(text);
}

/**
 * Reads every photo with the app's AI function (one file per call), tidying the menu after each
 * one so the owner ends up with a single clean menu instead of one copy of every category.
 * A photo that fails or has no dishes is skipped; the rest still count.
 */
export async function buildMenuFromPhotos(params: {
  files: File[];
  comercioId: string;
  token: string;
  prepare: (file: File) => Promise<File>;
  onProgress?: (p: MenuBatchProgress) => void;
}): Promise<MenuBatchResult> {
  const { files, comercioId, token } = params;
  if (!files.length) return { ok: false, text: 'Elige al menos una foto de tu carta 📷' };

  const start = await api(token, { json: { action: 'menu_prepare', comercioId } });
  if (start.status !== 200 || !start.data.ok) {
    return { ok: false, text: start.data.text || 'No pude preparar tu menú 😅 Intenta de nuevo.' };
  }
  const catalogName = start.data.catalogName || 'Menu principal';
  let known = start.data.categoryIds ?? [];
  let batch: string[] = [];
  let categories = 0;
  let products = 0;
  let aiProducts = 0;
  const emptyPhotos: number[] = [];
  const failedPhotos: number[] = [];
  let stoppedText: string | undefined;
  const total = files.length;

  for (let i = 0; i < files.length; i++) {
    const n = i + 1;
    params.onProgress?.({ index: n, total, phase: 'upload' });
    let prepared: File;
    try {
      prepared = await params.prepare(files[i]!);
    } catch (e) {
      failedPhotos.push(n);
      if (total === 1) return { ok: false, text: e instanceof Error ? e.message : 'No pude abrir esa foto. Prueba con otra.' };
      continue;
    }
    const form = new FormData();
    form.append('comercioId', comercioId);
    form.append('file', prepared);
    let up: { status: number; data: ApiReply };
    try {
      up = await api(token, { form });
    } catch {
      failedPhotos.push(n);
      continue;
    }
    if (up.status !== 200 || !up.data.ok || !up.data.imageUrl) {
      if (total === 1) return { ok: false, text: up.data.text || 'No pude subir la foto 😅 Intenta de nuevo.' };
      failedPhotos.push(n);
      continue;
    }

    params.onProgress?.({ index: n, total, phase: 'read' });
    let outcome = await runMenuAi({ token, comercioId, catalogName, imageUrl: up.data.imageUrl });
    // The AI service is sometimes saturated for a few seconds: one patient retry per photo.
    // (Never after a cut connection or timeout: the function may have finished and would duplicate dishes.)
    if (outcome.ok === false && /muy ocupada/i.test(outcome.text)) {
      await sleep(2500);
      outcome = await runMenuAi({ token, comercioId, catalogName, imageUrl: up.data.imageUrl });
    }
    if (outcome.ok === false) {
      if (isFatal(outcome.text)) {
        if (aiProducts === 0 && products === 0) return { ok: false, text: outcome.text };
        stoppedText = outcome.text;
        break;
      }
      failedPhotos.push(n);
      continue;
    }
    if (!outcome.createdProducts) {
      emptyPhotos.push(n);
      continue;
    }
    aiProducts += outcome.createdProducts;

    params.onProgress?.({ index: n, total, phase: 'tidy' });
    try {
      const tidy = await api(token, { json: { action: 'menu_consolidate', comercioId, knownIds: known, batchIds: batch } });
      if (tidy.status === 200 && tidy.data.ok) {
        known = tidy.data.categoryIds ?? known;
        batch = tidy.data.batchIds ?? batch;
        categories = tidy.data.categories ?? categories;
        products = tidy.data.products ?? products;
      } else {
        categories += outcome.createdCategories;
        products = Math.max(products, aiProducts);
      }
    } catch {
      categories += outcome.createdCategories;
      products = Math.max(products, aiProducts);
    }
  }

  if (!products && !aiProducts) {
    if (stoppedText) return { ok: false, text: stoppedText };
    return {
      ok: false,
      text:
        total === 1
          ? 'No encontré platos en esa foto 🧐 Prueba con una más nítida, de frente y con buena luz, o escribe tus platos.'
          : 'No encontré platos en esas fotos 🧐 Prueba con fotos más nítidas, de frente y con buena luz, o escribe tus platos.',
    };
  }
  // Several photos usually leave one category per photo: one last bounded pass groups the ones
  // that are the same kind of thing. Any failure simply keeps the menu as it is.
  if (batch.length >= 3) {
    params.onProgress?.({ index: total, total, phase: 'tidy' });
    try {
      const g = await api(token, { json: { action: 'menu_regroup', comercioId, categoryIds: batch } });
      if (g.status === 200 && g.data.ok) {
        categories = g.data.categories ?? categories;
        products = g.data.products ?? products;
      }
    } catch {
      /* keep the menu as it is */
    }
  }
  return { ok: true, categories, products: products || aiProducts, catalogName, emptyPhotos, failedPhotos, stoppedText };
}
