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
  normalizeShopSlug,
  normalizeWhatsappE164,
  planMenuConsolidation,
} from './_lib/onboarding';
import { planRegroupMoves, regroupWithModel, type RegroupCategory, type RegroupDish } from './_lib/menu-regroup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CORS = {
  methods: 'POST, OPTIONS',
  headers: 'authorization, content-type, accept',
};

const MENU_BUCKET = 'menu-scans';
const DEFAULT_CATALOG_NAME = 'Menu principal';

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
  /** Another business under an account that already has one (a second menu). */
  additional: z.boolean().optional(),
});

/** Abuse guard for the "another menu" path (a person with more than this talks to a human). */
const MAX_OWNED_SHOPS = 10;

const menuPrepareSchema = z.object({
  action: z.literal('menu_prepare'),
  comercioId: z.string().trim().min(1).max(64),
});

const idList = z.array(z.string().trim().min(1).max(64)).max(400);
const consolidateSchema = z.object({
  action: z.literal('menu_consolidate'),
  comercioId: z.string().trim().min(1).max(64),
  /** Categories that existed before the photo that was just read. */
  knownIds: idList,
  /** Categories adopted from the earlier photos of the same batch. */
  batchIds: idList,
});

const regroupSchema = z.object({
  action: z.literal('menu_regroup'),
  comercioId: z.string().trim().min(1).max(64),
  /** Categories of this batch; when omitted, every AI-made category of the shop. */
  categoryIds: idList.optional(),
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
 * writes) and get the first menu ready for the app's AI edge function (ownership check, photo
 * upload). The browser then calls that function with the owner's session, like the app does, so
 * a long menu is never cut by this route's time limit.
 */
export async function POST(req: Request) {
  if (!apiAllowed()) return json(req, { ok: false, error: 'disabled' }, 403);

  const user = await getUserFromBearerRequest(req);
  if (!user) return json(req, { ok: false, error: 'unauthorized' }, 401);

  // Several menu photos mean an upload + a tidy-up call each; creation itself is idempotent.
  const rate = consumeRateLimit(`business-onboarding:${user.id}`, 30, 60_000);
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
  if (action === 'menu_prepare') return menuPrepare(req, user.id, raw);
  if (action === 'menu_consolidate') return menuConsolidate(req, user.id, raw);
  if (action === 'menu_regroup') return menuRegroup(req, user.id, raw);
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
  const ownedList = membership.list.filter((s) => s.role === 'owner');
  const owned = ownedList[0];
  if (owned && !parsed.data.additional) {
    // Double taps / reloads must never create a second shop.
    return json(req, {
      ok: true,
      existing: true,
      comercioId: owned.comercioId,
      nombre: owned.nombre,
      slug: owned.slug,
    });
  }
  if (parsed.data.additional) {
    // A second menu is a deliberate choice, but a double tap (same name) still must not duplicate it.
    const key = normalizeShopSlug(parsed.data.nombre);
    const same = ownedList.find((s) => normalizeShopSlug(s.nombre) === key);
    if (same) {
      return json(req, { ok: true, existing: true, comercioId: same.comercioId, nombre: same.nombre, slug: same.slug });
    }
    if (ownedList.length >= MAX_OWNED_SHOPS) {
      return json(
        req,
        {
          ok: false,
          error: 'too_many_shops',
          text: 'Ya tienes muchos negocios en esta cuenta 🙌 Para agregar más, escríbenos y lo coordinamos con una persona.',
        },
        409,
      );
    }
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

async function menuPrepare(req: Request, userId: string, raw: unknown) {
  const parsed = menuPrepareSchema.safeParse(raw);
  if (!parsed.success) return json(req, { ok: false, error: 'invalid_fields' }, 400);
  const { res } = await ownedShopOr403(req, userId, parsed.data.comercioId);
  if (res) return res;
  return json(req, {
    ok: true,
    catalogName: await catalogNameFor(parsed.data.comercioId),
    categoryIds: await categoryIdsOf(parsed.data.comercioId),
  });
}

async function categoryIdsOf(comercioId: string): Promise<string[]> {
  const { data } = await getServiceSupabaseClient().from('categorias').select('id').eq('comercio_id', comercioId);
  return (data || []).map((r) => String((r as { id: unknown }).id));
}

/** Tidies what the last photo created: merge same-named categories, drop repeated dishes. */
async function menuConsolidate(req: Request, userId: string, raw: unknown) {
  const parsed = consolidateSchema.safeParse(raw);
  if (!parsed.success) return json(req, { ok: false, error: 'invalid_fields' }, 400);
  const { comercioId, knownIds, batchIds } = parsed.data;
  const { res } = await ownedShopOr403(req, userId, comercioId);
  if (res) return res;

  const sb = getServiceSupabaseClient();
  const { data: cats, error: catErr } = await sb
    .from('categorias')
    .select('id,nombre,orden,creado_por_ia')
    .eq('comercio_id', comercioId);
  if (catErr) return json(req, { ok: false, error: 'consolidate_failed' }, 500);
  const categories = (cats || []).map((c) => ({
    id: String(c.id),
    nombre: String(c.nombre ?? ''),
    orden: typeof c.orden === 'number' ? c.orden : Number(c.orden) || 0,
    creado_por_ia: c.creado_por_ia === true,
  }));
  const known = new Set(knownIds);
  const watched = categories
    .filter((c) => (!known.has(c.id) && c.creado_por_ia) || batchIds.includes(c.id))
    .map((c) => c.id);
  const { data: prods, error: prodErr } = watched.length
    ? await sb.from('productos').select('id,categoria_id,nombre,precio,creado_por_ia').in('categoria_id', watched)
    : { data: [], error: null };
  if (prodErr) return json(req, { ok: false, error: 'consolidate_failed' }, 500);
  const products = (prods || []).map((p) => ({
    id: String(p.id),
    categoria_id: p.categoria_id == null ? null : String(p.categoria_id),
    nombre: String(p.nombre ?? ''),
    precio: p.precio == null ? null : Number(p.precio),
    creado_por_ia: p.creado_por_ia === true,
  }));

  const plan = planMenuConsolidation({ categories, products, knownIds, batchIds });
  try {
    for (const move of plan.moves) {
      if (!move.productIds.length) continue;
      const { error } = await sb.from('productos').update({ categoria_id: move.toCategoryId }).in('id', move.productIds);
      if (error) throw error;
    }
    if (plan.deleteProductIds.length) {
      const { error } = await sb.from('productos').delete().in('id', plan.deleteProductIds);
      if (error) throw error;
    }
    for (const o of plan.orden) {
      const { error } = await sb.from('categorias').update({ orden: o.orden }).eq('id', o.categoryId);
      if (error) throw error;
    }
    if (plan.deleteCategoryIds.length) {
      const { error } = await sb.from('categorias').delete().in('id', plan.deleteCategoryIds);
      if (error) throw error;
    }
  } catch {
    return json(req, { ok: false, error: 'consolidate_failed' }, 500);
  }

  const gone = new Set(plan.deleteCategoryIds);
  return json(req, {
    ok: true,
    categoryIds: categories.map((c) => c.id).filter((id) => !gone.has(id)),
    batchIds: plan.batchIds,
    categories: plan.batchCategoryCount,
    products: plan.batchProductCount,
  });
}
/**
 * Once all photos are in: the model decides which AI-made categories are really one ("Cinnamon
 * Rolls" + "Box Qrolls" + "Rolls" → "Boxes") and fixes non-Spanish descriptions; this only applies
 * what validates. Never fails the flow: any problem leaves the menu as it was.
 */
async function menuRegroup(req: Request, userId: string, raw: unknown) {
  const parsed = regroupSchema.safeParse(raw);
  if (!parsed.success) return json(req, { ok: false, error: 'invalid_fields' }, 400);
  const { comercioId } = parsed.data;
  const { res } = await ownedShopOr403(req, userId, comercioId);
  if (res) return res;

  const sb = getServiceSupabaseClient();
  const { data: cats, error: catErr } = await sb
    .from('categorias')
    .select('id,nombre,orden,creado_por_ia')
    .eq('comercio_id', comercioId);
  if (catErr) return json(req, { ok: false, error: 'regroup_failed' }, 500);
  const all = (cats || []).map((c) => ({
    id: String(c.id),
    nombre: String(c.nombre ?? ''),
    orden: typeof c.orden === 'number' ? c.orden : Number(c.orden) || 0,
    ia: c.creado_por_ia === true,
  }));
  const asked = parsed.data.categoryIds ? new Set(parsed.data.categoryIds) : null;
  // Only categories the AI made (the owner's own are never touched), at most 40 per call.
  const regroupable = all.filter((c) => c.ia && (!asked || asked.has(c.id))).slice(0, 40);
  const unchanged = async () => {
    const ids = regroupable.map((c) => c.id);
    const { data: p } = ids.length ? await sb.from('productos').select('id').in('categoria_id', ids) : { data: [] };
    return json(req, { ok: true, changed: false, categories: ids.length, products: (p || []).length });
  };
  if (regroupable.length < 3) return unchanged();

  const { data: prods, error: prodErr } = await sb
    .from('productos')
    .select('id,categoria_id,nombre,descripcion,creado_por_ia')
    .in('categoria_id', regroupable.map((c) => c.id));
  if (prodErr) return json(req, { ok: false, error: 'regroup_failed' }, 500);
  const dishesOf = new Map<string, RegroupDish[]>();
  for (const p of prods || []) {
    const cid = p.categoria_id == null ? '' : String(p.categoria_id);
    const list = dishesOf.get(cid) || [];
    list.push({ id: String(p.id), nombre: String(p.nombre ?? ''), descripcion: String(p.descripcion ?? '') });
    dishesOf.set(cid, list);
  }
  const catsForModel: RegroupCategory[] = regroupable.map((c) => ({
    id: c.id,
    nombre: c.nombre,
    orden: c.orden,
    dishes: dishesOf.get(c.id) || [],
  }));

  const plan = await regroupWithModel(catsForModel);
  if (!plan) return unchanged();

  const inBatch = new Set(regroupable.map((c) => c.id));
  const moves = planRegroupMoves(
    catsForModel,
    plan,
    all.filter((c) => !inBatch.has(c.id)).map((c) => ({ id: c.id, nombre: c.nombre, orden: c.orden })),
  );
  const ownDish = new Set((prods || []).filter((p) => p.creado_por_ia === true).map((p) => String(p.id)));
  try {
    for (const m of moves.moves) {
      const { error } = await sb.from('productos').update({ categoria_id: m.toCategoryId }).in('id', m.productIds);
      if (error) throw error;
    }
    for (const k of moves.keep) {
      const patch: { orden: number; nombre?: string } = { orden: k.orden };
      if (k.rename) patch.nombre = k.rename;
      const { error } = await sb.from('categorias').update(patch).eq('id', k.categoryId);
      if (error) throw error;
    }
    if (moves.deleteCategoryIds.length) {
      const { error } = await sb.from('categorias').delete().in('id', moves.deleteCategoryIds);
      if (error) throw error;
    }
    for (const d of plan.descriptions) {
      if (!ownDish.has(d.productId)) continue;
      const { error } = await sb.from('productos').update({ descripcion: d.descripcion }).eq('id', d.productId);
      if (error) throw error;
    }
  } catch {
    return json(req, { ok: false, error: 'regroup_failed' }, 500);
  }

  const gone = new Set(moves.deleteCategoryIds);
  const left = regroupable.filter((c) => !gone.has(c.id));
  return json(req, {
    ok: true,
    changed: moves.deleteCategoryIds.length > 0 || plan.descriptions.length > 0,
    categories: left.length,
    products: (prods || []).length,
    categoryIds: left.map((c) => c.id),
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

  return json(req, { ok: true, imageUrl: pub.publicUrl, catalogName: await catalogNameFor(comercioId) });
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
