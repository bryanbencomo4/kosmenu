import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { appCorsPreflight, withAppCors } from '../../_lib/app-cors';
import { consumeRateLimit } from '../../_lib/rate-limit';
import { getUserFromBearerRequest } from '../../_lib/supabase-user-auth';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import { isBusinessAssistantApiEnabled } from '../../../_lib/business-assistant';
import { resolveMembership } from '../_lib/auth';
import { canManageCatalog, denied } from '../_lib/permissions';
import {
  BUSINESS_TYPES,
  buildNewShopRow,
  menuAiFailureText,
  normalizeShopSlug,
  normalizeWhatsappE164,
} from './_lib/onboarding';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** The AI reads a whole printed menu; it can take close to a minute. */
export const maxDuration = 60;

const CORS = {
  methods: 'POST, OPTIONS',
  headers: 'authorization, content-type, accept',
};

const MENU_BUCKET = 'menu-scans';
const DEFAULT_CATALOG_NAME = 'Menu principal';
const MENU_AI_TIMEOUT_MS = 55_000;
const MAX_MENU_TEXT = 2800;

export async function OPTIONS(req: Request) {
  return appCorsPreflight(req, CORS);
}

function json(req: Request, data: unknown, status = 200) {
  return withAppCors(req, NextResponse.json(data, { status }), CORS);
}

const createSchema = z.object({
  action: z.literal('create_business'),
  nombre: z.string().trim().min(2).max(80),
  categoria: z.enum(BUSINESS_TYPES),
  whatsapp: z.string().trim().min(7).max(24),
  ciudad: z.string().trim().max(160).optional(),
});

const menuTextSchema = z.object({
  action: z.literal('menu_text'),
  comercioId: z.string().trim().min(1).max(64),
  text: z.string().trim().min(3).max(MAX_MENU_TEXT),
});

function apiAllowed(): boolean {
  const vercelEnv = (process.env.VERCEL_ENV || '').trim().toLowerCase();
  return (
    isBusinessAssistantApiEnabled() ||
    (process.env.NODE_ENV || '') === 'test' ||
    vercelEnv === 'preview' ||
    vercelEnv === ''
  );
}

/**
 * In-chat onboarding for a new merchant: create the shop (same row the app's setup screen
 * writes) and build the first menu with the same AI edge function the app uses, so the owner
 * never has to leave the chat.
 */
export async function POST(req: Request) {
  if (!apiAllowed()) return json(req, { ok: false, error: 'disabled' }, 403);

  const user = await getUserFromBearerRequest(req);
  if (!user) return json(req, { ok: false, error: 'unauthorized' }, 401);

  const rate = consumeRateLimit(`business-onboarding:${user.id}`, 8, 60_000);
  if (!rate.ok) {
    return json(
      req,
      { ok: false, error: 'rate_limited', text: 'Vamos un poquito más despacio 🙏 Intenta de nuevo en un minuto.' },
      429,
    );
  }

  const contentType = req.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    return menuFromPhoto(req, user.id);
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json(req, { ok: false, error: 'invalid_body' }, 400);
  }
  const action = (raw as { action?: unknown } | null)?.action;
  if (action === 'create_business') return createBusiness(req, user.id, raw);
  if (action === 'menu_text') return menuFromText(req, user.id, raw);
  return json(req, { ok: false, error: 'unknown_action' }, 400);
}

async function createBusiness(req: Request, userId: string, raw: unknown) {
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    return json(req, { ok: false, error: 'invalid_fields', text: 'Revisa el nombre, el tipo y el WhatsApp 🙏' }, 400);
  }
  const whatsapp = normalizeWhatsappE164(parsed.data.whatsapp);
  if (!whatsapp) {
    return json(
      req,
      { ok: false, error: 'invalid_whatsapp', text: 'Ese WhatsApp no parece completo. Escríbelo con el código del país, ej. +58 412 1234567.' },
      400,
    );
  }

  const membership = await resolveMembership(userId);
  const owned = membership.list.find((s) => s.role === 'owner');
  if (owned) {
    // Double taps / reloads must never create a second shop.
    return json(req, {
      ok: true,
      existing: true,
      comercioId: owned.comercioId,
      nombre: owned.nombre,
      slug: owned.slug,
    });
  }

  const sb = getServiceSupabaseClient();
  const base = normalizeShopSlug(parsed.data.nombre) || 'mi-negocio';
  const slug = await firstFreeSlug(base);
  if (!slug) return json(req, { ok: false, error: 'slug_unavailable', text: 'No pude reservar el enlace de tu menú 😅 Prueba con otro nombre.' }, 409);

  let row = buildNewShopRow({
    ownerId: userId,
    nombre: parsed.data.nombre,
    slug,
    categoria: parsed.data.categoria,
    whatsapp,
    direccion: parsed.data.ciudad || '',
  });

  // Same tolerance as the app: optional columns missing in an environment are dropped and retried.
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, error } = await sb.from('comercios').insert(row).select('id,nombre,slug').single();
    if (!error && data) {
      return json(req, {
        ok: true,
        existing: false,
        comercioId: String(data.id),
        nombre: String(data.nombre || parsed.data.nombre),
        slug: data.slug ? String(data.slug) : slug,
      });
    }
    const missing = /column ["']?(\w+)["']? .*does not exist|Could not find the '(\w+)' column/i.exec(error?.message || '');
    const col = missing?.[1] || missing?.[2];
    if (col && col in row && !['owner_id', 'nombre', 'slug'].includes(col)) {
      const next = { ...row };
      delete next[col];
      row = next;
      continue;
    }
    if (/duplicate key|unique/i.test(error?.message || '')) {
      return json(req, { ok: false, error: 'slug_taken', text: 'Ese nombre ya está en uso 😅 Agrégale tu zona o un detalle, ej. "Arepera Luna Centro".' }, 409);
    }
    return json(req, { ok: false, error: 'insert_failed', text: 'No pude crear tu negocio ahora 😅 Intenta de nuevo en un momento.' }, 500);
  }
  return json(req, { ok: false, error: 'insert_failed', text: 'No pude crear tu negocio ahora 😅 Intenta de nuevo en un momento.' }, 500);
}

async function firstFreeSlug(base: string): Promise<string | null> {
  const sb = getServiceSupabaseClient();
  const candidates = [base, ...[2, 3, 4, 5].map((n) => `${base}-${n}`), `${base}-${randomBytes(2).toString('hex')}`];
  for (const candidate of candidates) {
    const { data, error } = await sb.from('comercios').select('id').eq('slug', candidate).limit(1);
    if (error) return null;
    if (!data || data.length === 0) return candidate;
  }
  return null;
}

async function ownedShopOr403(req: Request, userId: string, comercioId: string) {
  const membership = await resolveMembership(userId, comercioId);
  const shop = membership.selected;
  if (!shop || shop.comercioId !== comercioId) {
    return { shop: null, res: json(req, { ok: false, error: 'forbidden_shop' }, 403) };
  }
  if (!canManageCatalog(shop)) {
    return { shop: null, res: json(req, { ok: false, error: 'forbidden_role', text: denied('armar el menú', shop) }, 403) };
  }
  return { shop, res: null };
}

async function menuFromText(req: Request, userId: string, raw: unknown) {
  const parsed = menuTextSchema.safeParse(raw);
  if (!parsed.success) {
    return json(req, { ok: false, error: 'invalid_fields', text: 'Escríbeme al menos un plato con su precio 🙏' }, 400);
  }
  const { res } = await ownedShopOr403(req, userId, parsed.data.comercioId);
  if (res) return res;
  return runMenuAi(req, {
    prompt_text: parsed.data.text,
    comercio_id: parsed.data.comercioId,
  });
}

async function menuFromPhoto(req: Request, userId: string) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json(req, { ok: false, error: 'invalid_form' }, 400);
  }
  const comercioId = String(form.get('comercioId') || '').trim();
  const file = form.get('file');
  if (!comercioId || !(file instanceof File)) {
    return json(req, { ok: false, error: 'missing_file_or_comercio' }, 400);
  }
  const { res } = await ownedShopOr403(req, userId, comercioId);
  if (res) return res;

  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length < 32 || bytes.length > 10_000_000) {
    return json(req, { ok: false, error: 'file_size', text: 'Esa foto es muy pesada. Prueba con una más liviana (máx. 10 MB).' }, 400);
  }
  const type = file.type || 'image/jpeg';
  if (!type.startsWith('image/') && type !== 'application/pdf') {
    return json(req, { ok: false, error: 'not_image', text: 'Mándame una foto o un PDF de tu carta 📷' }, 400);
  }
  const ext = type === 'application/pdf' ? 'pdf' : type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
  const path = `${comercioId}/${Date.now()}_${randomBytes(3).toString('hex')}.${ext}`;
  const sb = getServiceSupabaseClient();
  const { error: upErr } = await sb.storage.from(MENU_BUCKET).upload(path, bytes, { contentType: type, upsert: false });
  if (upErr) {
    return json(req, { ok: false, error: 'upload_failed', text: 'No pude subir la foto 😅 Intenta de nuevo.' }, 500);
  }
  const { data: pub } = sb.storage.from(MENU_BUCKET).getPublicUrl(path);
  if (!pub?.publicUrl) return json(req, { ok: false, error: 'public_url_missing' }, 500);

  return runMenuAi(req, {
    file_url: pub.publicUrl,
    image_url: pub.publicUrl,
    comercio_id: comercioId,
  });
}

async function catalogNameFor(comercioId: string): Promise<string> {
  const sb = getServiceSupabaseClient();
  const { data } = await sb
    .from('catalogos')
    .select('nombre')
    .eq('comercio_id', comercioId)
    .order('orden', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  const name = String(data?.nombre || '').trim();
  return name || DEFAULT_CATALOG_NAME;
}

/** Calls `process-menu-gemini` with the owner's own session, exactly like the app does. */
async function runMenuAi(req: Request, body: Record<string, string>) {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const anon = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  const authorization = req.headers.get('authorization') || '';
  if (!url || !anon || !authorization) {
    return json(req, { ok: false, error: 'not_configured', text: menuAiFailureText(500, null) }, 500);
  }
  const catalogName = await catalogNameFor(body.comercio_id);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MENU_AI_TIMEOUT_MS);
  try {
    const res = await fetch(`${url}/functions/v1/process-menu-gemini`, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        apikey: anon,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...body, catalog_name: catalogName }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return json(req, { ok: false, error: 'menu_ai_failed', text: menuAiFailureText(res.status, data) }, 502);
    }
    const categories = Number(data.created_categories) || 0;
    const products = Number(data.created_products) || 0;
    return json(req, {
      ok: true,
      catalogName: String(data.catalog_name || catalogName),
      createdCategories: categories,
      createdProducts: products,
    });
  } catch {
    return json(req, { ok: false, error: 'menu_ai_timeout', text: menuAiFailureText(504, null) }, 504);
  } finally {
    clearTimeout(timer);
  }
}
