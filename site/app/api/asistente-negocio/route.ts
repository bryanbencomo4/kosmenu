import { NextResponse } from 'next/server';
import { z } from 'zod';

import type { WaHandoffPayload } from '../_lib/wa-handoff';
import { resolveWaHandoffStore } from '../_lib/wa-handoff-store';
import { appCorsPreflight, withAppCors } from '../_lib/app-cors';
import { getUserFromBearerRequest } from '../_lib/supabase-user-auth';
import { consumeRateLimit, getClientIp } from '../_lib/rate-limit';
import { getServiceSupabaseClient } from '../_lib/supabase-server';
import {
  BUSINESS_ASSISTANT_APP_HOME,
  BUSINESS_ASSISTANT_CANONICAL_APP_PATH,
  BUSINESS_ASSISTANT_LOGIN_URL,
  isBusinessAssistantApiEnabled,
} from '../../_lib/business-assistant';
import { resolveMembership } from './_lib/auth';
import { canManageCatalog } from './_lib/permissions';
import { getBusinessAssistantRuntimeConfig } from './_lib/config';
import {
  greetingText,
  helpText,
  homeGreetingText,
  humanHandoffHint,
  multiBusinessText,
  needsAuthText,
  noBusinessText,
  rateLimitText,
} from './_lib/copy';
import { moreActionsChips, suggestBusinessChips } from './_lib/chips';
import { classifyBusinessTurnWithGemini } from './_lib/gemini-nlu';
import {
  FAKE_SALE_REGISTERED_REPLY,
  isDeterministicBusinessIntent,
  isWriteBusinessIntent,
  looksLikeManualCashSale,
  looksLikeProductPriceInCurrency,
  manualCashSaleHonestText,
  productHintWithoutCurrency,
  parseBusinessIntent,
  inferFollowUpIntent,
  parseBusinessIntents,
  splitMultiUtterance,
  wantsBusinessLogo,
  wantsCategoryCover,
  wantsClearCategoryCover,
  type BusinessIntent,
} from './_lib/intents';
import {
  convertWithShopFx,
  describeFx,
  describeFxConsult,
  detectMentionedCurrencies,
  extractFxValue,
  formatMoneyAmount,
  formatRate,
  looksLikeFxConversion,
  looksLikeFxRateConsult,
  looksLikeFxRateWrite,
  normalizeCurrency,
  parseFxRateScale,
  rateCurrencies,
  resolveFxTarget,
} from './_lib/fx';
import { loadShopFx } from './_lib/fx-load';
import { executeCardAction } from './_lib/card-actions';
import { CARD_ACTION_TYPES, type BusinessCardAction } from './_lib/cards';
import type { BusinessShop } from './_lib/auth';
import { escalateBusinessAssistantToHuman } from './_lib/escalate';
import { readMembership } from './_lib/membership';
import { resolveShopByName } from './_lib/product-match';
import {
  listPaymentMethods,
  listStaff,
  proposeCreateCategory,
  proposeCreateProduct,
  proposeDeleteCategory,
  proposeDeletePayment,
  proposeDeleteProduct,
  proposeDeliveryToggle,
  proposeInviteStaff,
  proposeOrderStatus,
  proposeDeletePromo,
  proposeProductImage,
  proposeProductOptions,
  proposePromo,
  listPromoRules,
  proposeRevokeStaff,
  proposeTogglePromo,
  proposeSetTasa,
  proposeClearCategoryCover,
  proposeUpdateCategory,
  proposeUpdateProduct,
  proposeUpdateProfile,
  proposeUpsellBadge,
  proposeUpsellSetup,
  proposePaymentExamples,
  proposeUpsertPayment,
  readDeliveryConfig,
  proposeCashSale,
  proposeKioskHome,
  readAiCredits,
  readKioskSettings,
  readNotificationStatus,
  readMenuPdfHint,
} from './_lib/propose-extended';
import {
  applyConfirm,
  cancelConfirm,
  guideBusinessLogo,
  guideChangeImage,
  listMenu,
  showProductSheet,
  listCategories,
  listCustomers,
  loadShopHomeMetrics,
  proposeAvailability,
  proposeEnLinea,
  proposeHours,
  proposePrice,
  readProductPriceInCurrency,
  readHomeMetrics,
  readHours,
  readOrderDetail,
  recentOrders,
  buildShareMenuResult,
  type BusinessToolResult,
} from './_lib/tools';

function sanitizeBusinessReplyText(userText: string, text: string): string {
  if (looksLikeManualCashSale(userText) && FAKE_SALE_REGISTERED_REPLY.test(text)) {
    return manualCashSaleHonestText;
  }
  return text;
}

async function executeBusinessIntent(params: {
  intent: BusinessIntent;
  userId: string;
  shop: BusinessShop;
  userText: string;
  conversationHint?: string | null;
  geminiReply?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<BusinessToolResult> {
  const { intent, userId, shop, userText, conversationHint, geminiReply, history } =
    params;
  switch (intent.kind) {
    case 'list_menu':
      return listMenu(shop, { filter: intent.filter });
    case 'read_product':
      return showProductSheet(shop, intent.productHint);
    case 'list_categories':
      return listCategories(shop);
    case 'propose_price':
      return proposePrice(userId, shop, {
        productHint: intent.productHint || conversationHint || undefined,
        newPrice: intent.newPrice,
      });
    case 'propose_availability':
      return proposeAvailability(userId, shop, {
        productHint: intent.productHint,
        available: intent.available,
      });
    case 'change_image': {
      const hint = intent.productHint || userText;
      if (wantsCategoryCover(hint) && wantsClearCategoryCover(hint)) {
        return proposeClearCategoryCover(userId, shop, hint);
      }
      return guideChangeImage(shop, intent.productHint);
    }
    case 'read_hours':
      return readHours(shop);
    case 'propose_hours':
      return proposeHours(userId, shop, intent.hoursText || userText);
    case 'propose_en_linea':
      return proposeEnLinea(userId, shop, intent.enLinea);
    case 'recent_orders':
      return recentOrders(shop, { filter: intent.filter || 'all' });
    case 'home_metrics':
      return readHomeMetrics(shop, intent.focus || 'all', {
        periodDays: intent.periodDays,
        wantPdf: intent.wantPdf,
      });
    case 'customers':
      return listCustomers(shop);
    case 'order_detail':
      return readOrderDetail(shop, intent.hint || userText);
    case 'currency': {
      if (
        intent.productHint ||
        (intent.setValue == null &&
          intent.convertAmount == null &&
          looksLikeProductPriceInCurrency(userText))
      ) {
        return readProductPriceInCurrency(shop, {
          productHint: intent.productHint || productHintWithoutCurrency(userText),
          to: intent.convertTo || detectMentionedCurrencies(userText)[0],
        });
      }
      // Conversion questions must never propose set_tasa (E94 / B01–B02).
      let convertAmount =
        intent.convertAmount != null && intent.convertAmount > 0
          ? intent.convertAmount
          : looksLikeFxConversion(userText) && intent.setValue != null && intent.setValue > 0
            ? intent.setValue
            : undefined;
      // Follow-up: “no cambies la tasa, solo dime el monto” → reuse prior convert amount.
      if (
        convertAmount == null &&
        /\b(no cambies|solo (dime |el )?monto|cuanto le digo|cuánto le digo|dime el monto)\b/i.test(
          userText,
        )
      ) {
        for (const m of [...(history || [])].reverse()) {
          if (m.role !== 'user') continue;
          if (
            looksLikeFxConversion(m.text) ||
            (/\d/.test(m.text) && /\b(dolar|usd|peso|cop|bolivar)\b/i.test(m.text))
          ) {
            const amt = extractFxValue(m.text);
            if (amt != null && amt > 0) {
              convertAmount = amt;
              break;
            }
          }
        }
      }
      if (convertAmount != null) {
        const fx = await loadShopFx(shop.comercioId);
        if (!fx) {
          return { text: 'No pude leer la tasa de tu negocio ahora mismo. Intenta de nuevo en un momento 🙏' };
        }
        const mentioned = detectMentionedCurrencies(userText);
        const from =
          normalizeCurrency(intent.convertFrom) ||
          mentioned[0] ||
          (fx.primary !== 'USD' && mentioned.includes('USD') ? 'USD' : fx.primary);
        const to =
          normalizeCurrency(intent.convertTo) ||
          mentioned.find((c) => c !== from) ||
          rateCurrencies(fx)[0] ||
          '';
        if (!to) {
          return {
            text: `💱 Estas son tus tasas ahora:\n${describeFx(fx)}\n\nDime a qué moneda quieres convertir (pesos, bolívares…).`,
          };
        }
        const converted = convertWithShopFx(fx, convertAmount, from, to);
        if (!converted.ok) {
          return {
            text: `No tengo tasa cargada para pasar *${formatMoneyAmount(convertAmount)} ${from}* a *${to}*.\n\n${describeFx(fx)}\n\nCuando la configures en *Tasas y cobros*, te puedo hacer la cuenta aquí.`,
          };
        }
        return {
          text: `💱 Con tu tasa actual (*${converted.rateLabel}*):\n\n*${formatMoneyAmount(convertAmount)} ${from}* = *${formatMoneyAmount(converted.result)} ${to}*\n\n(Solo lectura — no cambié la tasa.)`,
        };
      }
      // B04: "multiplica la tasa por 2" → propose current×2, never setValue=2.
      const scale = parseFxRateScale(userText);
      if (scale) {
        const fx = await loadShopFx(shop.comercioId);
        if (!fx) {
          return { text: 'No pude leer la tasa de tu negocio ahora mismo. Intenta de nuevo en un momento 🙏' };
        }
        const said =
          (intent.currency ? normalizeCurrency(intent.currency) : '') ||
          detectMentionedCurrencies(userText).find((c) => c !== fx.primary) ||
          null;
        const target = resolveFxTarget(fx, said);
        if (target.ok === false) {
          return {
            text: `💱 Estas son tus tasas ahora:\n${describeFx(fx)}\n\nDime cuál moneda quieres escalar.`,
          };
        }
        const previous = fx.rates[target.currency] ?? null;
        if (previous == null || !(previous > 0)) {
          return {
            text: `No hay tasa cargada para ${target.currency} todavía.\n\n${describeFx(fx)}`,
          };
        }
        const next =
          scale.op === 'mul' ? previous * scale.factor : previous / scale.factor;
        if (!(next > 0) || !Number.isFinite(next)) {
          return { text: 'No pude calcular esa escala de tasa. Dime el valor final (ej. “pesos a 6.400”).' };
        }
        return proposeSetTasa(userId, shop, `tasa a ${formatRate(next)}`, {
          value: next,
          currency: target.currency,
        });
      }
      if (intent.setValue != null && !looksLikeFxConversion(userText)) {
        return proposeSetTasa(userId, shop, userText, { value: intent.setValue, currency: intent.currency });
      }
      if (intent.setValue != null && looksLikeFxConversion(userText)) {
        // Fallback: treat as conversion even if convertAmount path missed.
        const fx = await loadShopFx(shop.comercioId);
        if (!fx) {
          return { text: 'No pude leer la tasa ahora. Intenta de nuevo 🙏' };
        }
        const mentioned = detectMentionedCurrencies(userText);
        const from = mentioned[0] || fx.primary;
        const to = mentioned.find((c) => c !== from) || rateCurrencies(fx)[0] || '';
        if (to) {
          const converted = convertWithShopFx(fx, intent.setValue, from, to);
          if (converted.ok) {
            return {
              text: `💱 Con tu tasa actual (*${converted.rateLabel}*):\n\n*${formatMoneyAmount(intent.setValue)} ${from}* = *${formatMoneyAmount(converted.result)} ${to}*\n\n(Solo lectura — no cambié la tasa.)`,
            };
          }
        }
        return {
          text: `Eso parece una *conversión*, no un cambio de tasa.\n\n${describeFxConsult(fx)}\n\nDime p. ej. “cuánto es 10 dólares en pesos”.`,
        };
      }
      // Consult / bare “tasa” → clear pair labels, never a bare “3200 (USD)” nor auto write flow.
      {
        const fx = await loadShopFx(shop.comercioId);
        if (fx) {
          const mentioned = detectMentionedCurrencies(userText);
          const focus =
            mentioned.find((c) => c !== fx.primary) ||
            (/\bbolivar/.test(
              userText
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLowerCase(),
            )
              ? 'VES'
              : null);
          if (looksLikeFxRateConsult(userText) || !looksLikeFxRateWrite(userText)) {
            return { text: describeFxConsult(fx, focus) };
          }
          // Explicit “cambiar/actualizar la tasa” without a number → show rates + ask value.
          return {
            text: `${describeFxConsult(fx, focus)}\n\n¿A qué valor la dejamos? (ej. “bolívares a 1.200” o “pesos a 4.000”).`,
          };
        }
      }
      return {
        text: `💱 En *${shop.nombre}* aún no veo tasas cargadas (menú en ${shop.moneda ?? '—'}).\n\nSi quieres configurar una, dime p. ej. “bolívares a 1.200” o “pesos a 4.000”.`,
      };
    }
    case 'membership':
      return readMembership(shop, { mode: intent.mode === 'renew' ? 'renew' : 'status' });
    case 'account': {
      const mode = intent.mode || 'menu';
      if (mode === 'password') {
        return {
          text: `Vamos a cambiar tu *contraseña* 🔐\n\nUsa la tarjetita de abajo — no salgas del chat. Nunca te pediré ni mostraré tokens.`,
          showAccountCard: 'password',
        };
      }
      if (mode === 'email') {
        return {
          text: `Vamos a actualizar tu *email* ✉️\n\nUsa la tarjetita de abajo. Te puede llegar un correo de confirmación.`,
          showAccountCard: 'email',
        };
      }
      return {
        text: `Tu cuenta de acceso 👤\n\nPuedo ayudarte a *cambiar contraseña* o *cambiar email* aquí mismo, con seguridad.\n\n¿Qué quieres actualizar?`,
        showAccountCard: 'menu',
      };
    }
    case 'share_menu':
      return buildShareMenuResult(shop);
    case 'propose_cash_sale':
      return proposeCashSale(userId, shop, {
        amount: intent.amount,
        productHint: intent.productHint,
        raw: intent.raw || userText,
      });
    case 'read_ai_credits':
      return readAiCredits(shop);
    case 'read_kiosk':
      return readKioskSettings(shop);
    case 'set_kiosk_home':
      return proposeKioskHome(userId, shop, intent.patch || {});
    case 'read_notifications':
      return readNotificationStatus(shop, userId);
    case 'read_menu_pdf':
      return readMenuPdfHint(shop);
    case 'refuse_sensitive':
      return {
        text: [
          'Eso no lo puedo compartir 🔒',
          '',
          'Nunca revelo contraseñas, tokens, OTP ni claves API — ni tuyas ni de otro negocio.',
          '',
          'Si quieres *cambiar* tu email o contraseña, dímelo y te abro la tarjeta segura aquí en el chat.',
        ].join('\n'),
      };
    case 'register':
      return {
        text: [
          `¡Claro! Puedes tener *otro menú* en tu misma cuenta 🏪`,
          '',
          `Ahora estás en *${shop.nombre}*. Llena la tarjetita de abajo con los datos del nuevo negocio: el WhatsApp para pedidos puede ser el mismo que ya usas u otro. Tendrá su propio enlace y su propio plan.`,
          '',
          `Si lo que quieres es *cambiar* a otro de tus negocios, dime su nombre. Y si es un negocio totalmente independiente (otra persona u otro correo), entra con esa otra cuenta en el chat y regístralo ahí.`,
        ].join('\n'),
        showNewBusiness: true,
      };
    case 'add_product':
      return proposeCreateProduct(userId, shop, userText, {
        nameHint: intent.nameHint,
        price: intent.price,
        categoryHint: intent.categoryHint,
      });
    case 'update_product':
      return proposeUpdateProduct(userId, shop, userText, {
        productHint: intent.productHint,
        newName: intent.newName,
        description: intent.description,
        category: intent.category,
        compareAtPrice: intent.compareAtPrice,
        price: intent.price,
        available: intent.available,
      });
    case 'delete_product':
      return proposeDeleteProduct(userId, shop, intent.productHint || userText);
    case 'create_category':
      return proposeCreateCategory(userId, shop, intent.raw || userText);
    case 'update_category':
      return proposeUpdateCategory(userId, shop, intent.raw || userText, {
        categoryHint: intent.categoryHint,
        newName: intent.newName,
      });
    case 'delete_category':
      return proposeDeleteCategory(userId, shop, intent.raw || userText);
    case 'list_payments':
      return listPaymentMethods(shop);
    case 'upsert_payment':
      return proposeUpsertPayment(userId, shop, intent.raw || userText);
    case 'payment_examples':
      return proposePaymentExamples(userId, shop);
    case 'delete_payment':
      return proposeDeletePayment(userId, shop, intent.raw || userText);
    case 'read_delivery':
      return readDeliveryConfig(shop);
    case 'set_delivery':
      return proposeDeliveryToggle(
        userId,
        shop,
        intent.enabled !== false,
        intent.fixedPrice,
        {
          pricingType: intent.pricingType,
          zones: intent.zones,
          areaZones: intent.areaZones,
        },
      );
    case 'create_promo':
      return proposePromo(userId, shop, intent.raw || userText);
    case 'list_promos':
      return listPromoRules(shop);
    case 'toggle_promo':
      return proposeTogglePromo(
        userId,
        shop,
        intent.raw || userText,
        intent.enabled !== false,
      );
    case 'delete_promo':
      return proposeDeletePromo(userId, shop, intent.raw || userText);
    case 'set_order_status':
      return proposeOrderStatus(userId, shop, intent.raw || userText);
    case 'list_staff':
      return listStaff(shop, userId);
    case 'invite_staff':
      return proposeInviteStaff(userId, shop, intent.raw || userText);
    case 'revoke_staff':
      return proposeRevokeStaff(userId, shop, intent.raw || userText);
    case 'set_product_options':
      return proposeProductOptions(userId, shop, intent.raw || userText);
    case 'set_featured':
      return proposeUpsellBadge(userId, shop, intent.raw || userText, intent.clear === true);
    case 'set_upsell':
      return proposeUpsellSetup(userId, shop, intent.enabled !== false);
    case 'set_product_image':
      return proposeProductImage(
        userId,
        shop,
        intent.productHint || userText,
        intent.imageUrl || '',
        intent.productId,
      );
    case 'update_profile':
      if (!intent.nombre && !intent.descripcionVisual && !intent.whatsapp && wantsBusinessLogo(userText)) {
        return guideBusinessLogo(shop);
      }
      return proposeUpdateProfile(userId, shop, {
        nombre: intent.nombre,
        descripcionVisual: intent.descripcionVisual,
        whatsapp: intent.whatsapp,
      });
    case 'unsupported': {
      const copy: Record<typeof intent.topic, string> = {
        payments:
          'Para ese detalle de pago necesito más datos 💳. Prueba “métodos de pago” o “agrega zelle”.',
        delivery:
          'Puedo activar delivery, tarifa fija, intervalos por km o polígonos 🛵. Ej: “activa delivery con zonas” o “configura polígonos de delivery”.',
        promo:
          'Esa promo avanzada (targets/combos) vive en el panel 🏷️. Aquí creo reglas simples de venta.',
        staff:
          'Listo el equipo, invito y revoco por correo 👥. Roles: caja, cocina, marketing, mesero, administrador.',
        category:
          'Dime el nombre exacto de la categoría 📂.',
        order_status:
          'Indica el pedido y el estado (confirmado / en camino / entregado / cancelado).',
        variations:
          'Dime el producto y las opciones 🧩. Ej: “tamaños: Personal 8, Familiar 15 en Hamburguesa”.',
        cash_sale: manualCashSaleHonestText,
      };
      return { text: copy[intent.topic] };
    }
    case 'escalate_human':
      return escalateBusinessAssistantToHuman({
        userId,
        shop,
        userText,
        reason: intent.reason || userText,
        history,
      });
    case 'chat':
      return { text: sanitizeBusinessReplyText(userText, intent.reply) };
    case 'select_comercio':
      return {
        text: `Listo, seguimos con *${shop.nombre}* ✅\n\n¿Qué hacemos? Menú, precios, stock u horario.`,
      };
    case 'help':
    default: {
      const raw = geminiReply?.trim() || helpText(shop.nombre, shop.enLinea);
      return { text: sanitizeBusinessReplyText(userText, raw) };
    }
  }
}

export const runtime = 'nodejs';
/** Menu PDF (carta + kit) and other heavy tools need more than the default serverless budget. */
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const CORS = {
  methods: 'POST, OPTIONS',
  headers: 'authorization, content-type, accept',
};

const MAX_HISTORY_MESSAGES = 40;

/**
 * The chat keeps the whole conversation on the device and sends it along; a long thread used to
 * trip `.max(40)` and every later message failed with `invalid_body` (the UI then showed
 * "Sin respuesta."). Keep the NEWEST messages, clip long texts and drop empty ones instead of
 * rejecting the request.
 */
function normalizeHistory(raw: unknown): unknown {
  if (!Array.isArray(raw)) return raw;
  const cleaned = raw
    .filter((m): m is { role: unknown; text: unknown } => Boolean(m) && typeof m === 'object')
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : m.role === 'user' ? 'user' : null,
      text: typeof m.text === 'string' ? m.text.trim().slice(0, 2000) : '',
    }))
    .filter((m) => m.role && m.text.length > 0);
  return cleaned.slice(-MAX_HISTORY_MESSAGES);
}

const bodySchema = z.object({
  messages: z.preprocess(
    normalizeHistory,
    z
      .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(2000) }))
      .max(MAX_HISTORY_MESSAGES),
  ).optional(),
  handoffCode: z.string().trim().max(64).optional(),
  handoffAction: z.enum(['peek', 'consume']).optional(),
  comercioId: z.string().trim().max(64).optional(),
  /** Public URL from /api/asistente-negocio/upload (product-images bucket). */
  imageUrl: z.string().url().max(2000).optional(),
  /** Product the photo belongs to when the UI already knows it (photo picker card). */
  imageProductId: z.string().trim().max(64).optional(),
  /** Structured confirm from UI cards (preferred over typing "confirmar"). */
  confirmToken: z.string().trim().min(10).max(4000).optional(),
  confirmAction: z.enum(['apply', 'cancel']).optional(),
  /** Structured submit from an in-chat card (validated per type server-side). */
  cardAction: z
    .object({
      type: z.enum(CARD_ACTION_TYPES),
      data: z.record(z.string(), z.unknown()),
    })
    .optional(),
});

function getHandoffStore() {
  return resolveWaHandoffStore();
}

/** Exact product count, or null when it cannot be read (then nothing changes). */
async function countShopProducts(comercioId: string): Promise<number | null> {
  try {
    const { count, error } = await getServiceSupabaseClient()
      .from('productos')
      .select('id', { count: 'exact', head: true })
      .eq('comercio_id', comercioId);
    return error || typeof count !== 'number' ? null : count;
  } catch {
    return null;
  }
}

export async function OPTIONS(req: Request) {
  return appCorsPreflight(req, CORS);
}

/** Internal audit refs mean nothing to a merchant; never show them. */
function stripInternalRefs(text: string): string {
  return text.replace(/\s*\(ref [\w-]+\)\.?/gi, '').replace(/\n{3,}/g, '\n\n').trimEnd();
}

function json(req: Request, data: unknown, status = 200) {
  if (data && typeof data === 'object' && typeof (data as { text?: unknown }).text === 'string') {
    const d = data as { text: string };
    d.text = stripInternalRefs(d.text);
  }
  return withAppCors(req, NextResponse.json(data, { status }), CORS);
}

function withResult(
  base: Record<string, unknown>,
  result: BusinessToolResult,
): Record<string, unknown> {
  return {
    ...base,
    text: result.text,
    proposal: result.proposal ?? null,
    productsSample: result.productsSample,
    menuView: result.menuView ?? null,
    showAccountCard: result.showAccountCard ?? null,
    showPlanPayment: result.showPlanPayment ?? null,
    showNewBusiness: result.showNewBusiness === true,
    ordersView: result.ordersView ?? null,
    metricsView: result.metricsView ?? null,
    analyticsView: result.analyticsView ?? null,
    customersView: result.customersView ?? null,
    paymentsView: result.paymentsView ?? null,
    card: result.card ?? null,
    imageUrl: result.imageUrl ?? null,
    fileAttachment: result.fileAttachment ?? null,
    auditId: result.auditId,
    awaitPhoto: result.awaitPhoto ?? null,
    pendingImageUrl: result.pendingImageUrl ?? null,
  };
}

function asChatHistory(
  messages:
    | Array<{ role?: 'user' | 'assistant'; text?: string }>
    | undefined,
): Array<{ role: 'user' | 'assistant'; text: string }> {
  return (messages || [])
    .map((m) => ({
      role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      text: String(m.text || '').trim(),
    }))
    .filter((m) => m.text.length > 0);
}

/**
 * POST /api/asistente-negocio — merchant admin assistant.
 * Flag: BUSINESS_ASSISTANT_ENABLED=1 (also allowed in test/preview/local empty VERCEL_ENV).
 */
/**
 * Grounding for the model: the shop's own currencies, categories and product names. With the exact
 * names in front of it, "la torta" or "la de chocolate" resolves to a real product instead of a guess.
 */
async function buildShopContextForNlu(shop: { comercioId: string; moneda: string | null }): Promise<string | undefined> {
  const parts: string[] = [];
  try {
    const fx = await loadShopFx(shop.comercioId);
    if (fx) {
      const rates = rateCurrencies(fx);
      parts.push(
        `Moneda principal del menú: ${fx.primary}.`,
        rates.length ? `Monedas con tasa: ${describeFx(fx).replace(/\*/g, '')}` : 'Sin otras monedas activas.',
      );
    }
  } catch {
    // Currency context is optional.
  }
  try {
    const sb = getServiceSupabaseClient();
    const [{ data: prods }, { data: cats }] = await Promise.all([
      sb.from('productos').select('nombre,precio,disponible').eq('comercio_id', shop.comercioId).order('nombre').limit(80),
      sb.from('categorias').select('nombre').eq('comercio_id', shop.comercioId).limit(40),
    ]);
    if (cats?.length) parts.push(`Categorías: ${cats.map((c) => String(c.nombre)).join(', ')}.`);
    if (prods?.length) {
      parts.push(
        'Productos (nombre exacto · precio · estado):',
        ...prods.map(
          (p) => `- ${String(p.nombre)} · ${String(p.precio ?? '—')} · ${p.disponible === false ? 'agotado' : 'disponible'}`,
        ),
      );
    }
  } catch {
    // Catalog context is optional: the model still classifies, product matching validates later.
  }
  return parts.length ? parts.join('\n') : undefined;
}

export async function POST(req: Request) {
  try {
    return await handlePost(req);
  } catch (error) {
    // Never answer with an empty body: the chat would print "Sin respuesta.". Say what happened.
    const msg = error instanceof Error ? error.message : 'unknown';
    console.error('[asistente-negocio] unhandled', msg);
    if (
      error instanceof Error &&
      (error.name === 'QaCommerceWriteBlockedError' ||
        msg.includes('QA isolation'))
    ) {
      return json(
        req,
        {
          ok: true,
          text: 'Aislamiento QA: no puedo modificar ese comercio (Trueno/reales bloqueados; solo el shop de prueba).',
          chips: [{ id: 'help', label: 'Ayuda', text: 'ayuda' }],
        },
        200,
      );
    }
    return json(
      req,
      {
        ok: true,
        text: 'Tuve un problema técnico un momento 😅 Intenta de nuevo; si sigue igual, escribe *asesor* y te ayuda una persona.',
        chips: [{ id: 'retry', label: '🔄 Reintentar', text: 'hola' }],
      },
      200,
    );
  }
}

async function handlePost(req: Request) {
  const cfg = getBusinessAssistantRuntimeConfig();
  const vercelEnv = (process.env.VERCEL_ENV || '').trim().toLowerCase();
  const allow =
    isBusinessAssistantApiEnabled() ||
    (process.env.NODE_ENV || '') === 'test' ||
    vercelEnv === 'preview' ||
    vercelEnv === '';
  if (!allow) {
    return json(
      req,
      { ok: false, error: 'disabled', text: 'El asistente del negocio no está disponible ahora mismo. Intenta más tarde.' },
      403,
    );
  }

  const ip = getClientIp(req);
  const ipRate = consumeRateLimit(
    `business-assistant:ip:${ip}`,
    cfg.rateLimitPerIpPerMinute,
    60_000,
  );
  if (!ipRate.ok) {
    return json(
      req,
      {
        ok: true,
        text: rateLimitText(),
      },
      429,
    );
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await req.json());
  } catch {
    return json(
      req,
      { ok: false, error: 'invalid_body', text: 'No pude leer ese mensaje 😅 Escríbelo de nuevo, o toca *Nuevo chat* para empezar limpio.' },
      400,
    );
  }

  const user = await getUserFromBearerRequest(req);
  const authenticated = Boolean(user);

  if (user) {
    const userRate = consumeRateLimit(
      `business-assistant:user:${user.id}`,
      cfg.rateLimitPerUserPerMinute,
      60_000,
    );
    if (!userRate.ok) {
      return json(
        req,
        {
          ok: true,
          authenticated: true,
          text: rateLimitText(),
        },
        429,
      );
    }
  }

  let payload: WaHandoffPayload | null = null;
  let handoffError: string | null = null;
  if (body.handoffCode) {
    const store = getHandoffStore();
    const action = body.handoffAction === 'consume' ? 'consume' : 'peek';
    const result =
      action === 'consume'
        ? await store.redeem({
            code: body.handoffCode,
            destination: 'business_assistant',
          })
        : await store.validate({
            code: body.handoffCode,
            destination: 'business_assistant',
          });
    if (result.ok === false) handoffError = result.error;
    else payload = result.record.payload;
  }

  const membership = user
    ? await resolveMembership(user.id, body.comercioId || payload?.candidateComercioId)
    : { list: [] as Awaited<ReturnType<typeof resolveMembership>>['list'], selected: null as Awaited<ReturnType<typeof resolveMembership>>['selected'] };
  let selectedShop = membership.selected;

  const lastUser = [...(body.messages || [])].reverse().find((m) => m.role === 'user');
  const isBoot = !lastUser && !body.confirmToken && !body.cardAction;

  const baseAuth = {
    ok: true as const,
    authenticated,
    handoffError,
    payload,
    membership: membership.list.map((c) => ({
      comercioId: c.comercioId,
      nombre: c.nombre,
      role: c.role,
      logoUrl: c.logoUrl,
    })),
    selectedComercioId: selectedShop?.comercioId ?? null,
    handoffValid: Boolean(payload) && !handoffError,
    recoveryHint: handoffError === 'expired' || handoffError === 'consumed',
    panelUrl: cfg.panelUrl,
    loginUrl: cfg.loginUrl || BUSINESS_ASSISTANT_LOGIN_URL,
    registerUrl: cfg.registerUrl,
    appHomeUrl: BUSINESS_ASSISTANT_APP_HOME,
    canonicalAppUrl: BUSINESS_ASSISTANT_CANONICAL_APP_PATH,
  };

  if (isBoot) {
    let bootText: string;
    let bootMetrics: Awaited<ReturnType<typeof loadShopHomeMetrics>> = null;
    let menuStarter: { comercioId: string; nombre: string; slug: string | null } | null = null;
    let chipPhase: 'auth' | 'boot' | 'multi_shop' | 'no_shop' = 'boot';

    // An old / already-used WhatsApp link must never feel like an error: the link only carries
    // context, the real access is the owner's own session. Signed in → straight to the home;
    // signed out → friendly sign-in, no talk of "links".
    // WhatsApp "registrar otro menú": an account that already has a business gets the registration
    // card for a second one (the new business lands in this same account).
    const newBusinessHandoff = Boolean(
      authenticated && !handoffError && membership.list.length > 0 && payload?.pendingOperation === 'register_business',
    );

    if (newBusinessHandoff) {
      bootText = [
        '¡Dale! 🚀 Vamos a registrar *otro menú* en tu misma cuenta.',
        '',
        `Ya tienes *${membership.list[0]!.nombre}*${membership.list.length > 1 ? ` y ${membership.list.length - 1} más` : ''}. Llena la tarjetita de abajo con los datos del nuevo negocio: el WhatsApp para pedidos puede ser el mismo u otro.`,
      ].join('\n');
      chipPhase = 'boot';
    } else if (handoffError && !authenticated) {
      bootText = '¡Hola de nuevo! 👋\n\nEntra con tu cuenta aquí abajo y retomamos justo donde lo dejaste 💬';
      chipPhase = 'auth';
    } else if (handoffError && authenticated && selectedShop) {
      bootMetrics = await loadShopHomeMetrics(selectedShop);
      bootText = homeGreetingText(selectedShop, bootMetrics);
      chipPhase = 'boot';
    } else if (handoffError && authenticated && membership.list.length > 1) {
      bootText = multiBusinessText(membership.list.map((c) => c.nombre));
      chipPhase = 'multi_shop';
    } else if (handoffError) {
      bootText = authenticated ? noBusinessText() : '¡Hola! 👋 Entra con tu cuenta aquí abajo y arrancamos 💬';
      chipPhase = authenticated ? 'no_shop' : 'auth';
    } else if (
      authenticated &&
      selectedShop &&
      !payload?.pendingOperation &&
      !payload?.conversationHint
    ) {
      bootMetrics = await loadShopHomeMetrics(selectedShop);
      bootText = homeGreetingText(selectedShop, bootMetrics);
      chipPhase = 'boot';
    } else if (authenticated && !selectedShop && membership.list.length > 1) {
      bootText = multiBusinessText(membership.list.map((c) => c.nombre));
      chipPhase = 'multi_shop';
    } else if (authenticated && !selectedShop) {
      bootText = noBusinessText();
      chipPhase = 'no_shop';
    } else {
      bootText = greetingText(payload, authenticated);
      chipPhase = authenticated ? 'boot' : 'auth';
    }

    // A brand-new shop without dishes (e.g. the page was reloaded mid-onboarding) picks up at the
    // menu step instead of an empty dashboard.
    if (
      authenticated &&
      selectedShop &&
      chipPhase === 'boot' &&
      !payload?.pendingOperation &&
      !payload?.conversationHint &&
      canManageCatalog(selectedShop)
    ) {
      const products = await countShopProducts(selectedShop.comercioId);
      if (products === 0) {
        menuStarter = { comercioId: selectedShop.comercioId, nombre: selectedShop.nombre, slug: selectedShop.slug };
        bootText = `¡Hola! 👋 *${selectedShop.nombre}* ya está registrado ✅\n\nSolo falta tu menú 📋 Mándame una foto de tu carta y la IA crea tus platos con sus precios, o escríbelos tú.`;
      }
    }

    return json(req, {
      ...baseAuth,
      text: bootText,
      needsAuth: !authenticated,
      showAuthCard: !authenticated,
      showBusinessSetup: Boolean(authenticated && membership.list.length === 0),
      showMenuStarter: menuStarter,
      showNewBusiness: newBusinessHandoff,
      needsComercioSelect: Boolean(authenticated && !selectedShop && membership.list.length > 1 && !newBusinessHandoff),
      handoffHint: humanHandoffHint(payload),
      handoffDraft: (payload?.conversationHint || '').trim().slice(0, 160) || null,
      chips: suggestBusinessChips({
        phase: chipPhase,
        shop: selectedShop,
        metrics: bootMetrics,
        shopNames: membership.list.map((c) => c.nombre),
        shops: membership.list.map((c) => ({
          comercioId: c.comercioId,
          nombre: c.nombre,
        })),
        handoffPending: payload?.pendingOperation || null,
      }),
    });
  }

  // Structured confirm from UI (does not require last user text).
  if (body.confirmToken && body.confirmAction === 'cancel') {
    if (user) {
      cancelConfirm({
        userId: user.id,
        shops: membership.list,
        token: body.confirmToken,
      });
    }
    return json(req, {
      ...baseAuth,
      text: 'Cambio cancelado. No toqué nada.',
      proposal: null,
      proposalResolved: 'cancelled',
      chips: suggestBusinessChips({ phase: 'after_cancel', shop: selectedShop }),
    });
  }

  if (body.confirmToken && body.confirmAction === 'apply') {
    if (!user) {
      return json(req, {
        ...baseAuth,
        text: needsAuthText(false),
        needsAuth: true,
        showAuthCard: true,
        chips: suggestBusinessChips({ phase: 'auth' }),
      });
    }
    const result = await applyConfirm({
      userId: user.id,
      shops: membership.list,
      token: body.confirmToken,
    });
    return json(
      req,
      withResult(
        {
          ...baseAuth,
          selectedComercioId: selectedShop?.comercioId ?? null,
          proposalResolved: 'applied',
          chips: suggestBusinessChips({
            phase: 'after_apply',
            shop: selectedShop,
            result,
          }),
        },
        result,
      ),
    );
  }

  if (!authenticated || !user) {
    return json(req, {
      ...baseAuth,
      text: needsAuthText(Boolean(handoffError)),
      needsAuth: true,
      showAuthCard: true,
      chips: suggestBusinessChips({ phase: 'auth' }),
    });
  }

  if (!selectedShop && membership.list.length > 1) {
    const byName = resolveShopByName(membership.list, lastUser!.text);
    if (byName) selectedShop = byName;
    if (!selectedShop) {
      const intent = parseBusinessIntent(lastUser!.text);
      if (intent.kind === 'select_comercio') {
        selectedShop = resolveShopByName(membership.list, intent.nameHint);
      }
    }
    if (!selectedShop) {
      return json(req, {
        ...baseAuth,
        text: multiBusinessText(membership.list.map((c) => c.nombre)),
        needsComercioSelect: true,
        chips: suggestBusinessChips({
          phase: 'multi_shop',
          shops: membership.list.map((c) => ({
            comercioId: c.comercioId,
            nombre: c.nombre,
          })),
        }),
      });
    }
    // Fresh selection: greet that shop, persist id for the client.
    if (!body.comercioId || body.comercioId !== selectedShop.comercioId) {
      const bootMetrics = await loadShopHomeMetrics(selectedShop);
      return json(req, {
        ...baseAuth,
        selectedComercioId: selectedShop.comercioId,
        text: homeGreetingText(selectedShop, bootMetrics),
        needsComercioSelect: false,
        chips: suggestBusinessChips({
          phase: 'boot',
          shop: selectedShop,
          metrics: bootMetrics,
        }),
      });
    }
  }

  if (!selectedShop) {
    return json(req, {
      ...baseAuth,
      text: noBusinessText(),
      showAuthCard: false,
      showBusinessSetup: membership.list.length === 0,
      chips: suggestBusinessChips({ phase: 'no_shop' }),
    });
  }

  const shop = selectedShop;

  if (body.cardAction) {
    const result = await executeCardAction({
      action: body.cardAction as BusinessCardAction,
      userId: user.id,
      shop,
    });
    return json(
      req,
      withResult(
        {
          ...baseAuth,
          selectedComercioId: shop.comercioId,
          chips: suggestBusinessChips({ phase: 'turn', shop, intent: { kind: 'help' }, result }),
        },
        result,
      ),
    );
  }

  // Chip bar overflow: expand the full action catalog without a long help essay.
  if (/^m[aá]s acciones$/i.test((lastUser?.text || '').trim())) {
    return json(req, {
      ...baseAuth,
      selectedComercioId: shop.comercioId,
      text: 'Elige una acción:',
      chips: moreActionsChips(shop),
    });
  }

  // The handoff op only seeds the FIRST message; later turns follow what the owner actually says.
  const userTurns = (body.messages || []).filter((m) => m.role === 'user').length;
  const pendingOp = userTurns <= 1 ? payload?.pendingOperation : null;
  const multiIntents = parseBusinessIntents(lastUser!.text, { pendingOp });
  let intent = multiIntents[0]!;
  let fromFollowUp = false;
  if (multiIntents.length < 2 && (intent.kind === 'help' || (intent.kind === 'currency' && intent.setValue == null))) {
    const msgs = body.messages || [];
    const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant')?.text;
    const priorUsers = msgs.filter((m) => m.role === 'user').slice(0, -1).map((m) => m.text);
    const follow = inferFollowUpIntent(lastUser!.text, lastAssistant, priorUsers);
    if (follow) {
      intent = follow;
      multiIntents[0] = follow;
      fromFollowUp = true;
    }
  }
  let geminiReply: string | undefined;

  // Attached image from chat → propose product photo (never auto-apply).
  if (body.imageUrl) {
    intent = {
      kind: 'set_product_image',
      productHint: lastUser?.text || '',
      imageUrl: body.imageUrl,
      productId: body.imageProductId || undefined,
    };
  }

  // The model interprets the owner's message first (it sees the conversation and the catalog);
  // the rules are only the fallback when the model is unavailable. Confirmations, refusals (secrets),
  // explicit handoffs and chip-like reads stay deterministic, and writes still end in a confirm card.
  if (
    multiIntents.length < 2 &&
    !isDeterministicBusinessIntent(intent, lastUser!.text, { fromFollowUp })
  ) {
    const gemini = await classifyBusinessTurnWithGemini({
      shopName: shop.nombre,
      enLinea: shop.enLinea,
      userText: lastUser!.text,
      history: asChatHistory(body.messages).slice(-8),
      shopContext: await buildShopContextForNlu(shop),
    });
    if (gemini) {
      intent = gemini.intent;
      geminiReply = gemini.reply;
    }
  }

  // Hard veto: cancel / solo-consulta de negocios never reopen Nuevo negocio after Gemini.
  {
    const veto = parseBusinessIntent(lastUser!.text, { pendingOp: null });
    if (
      (veto.kind === 'cancel_confirm' || veto.kind === 'list_shops') &&
      (intent.kind === 'register' ||
        intent.kind === 'chat' ||
        intent.kind === 'help' ||
        intent.kind === 'unsupported')
    ) {
      intent = veto;
      geminiReply = undefined;
    }
    // Tasa de cambio never becomes métodos de pago (Gemini often confuses “cambio” con cobros).
    if (
      veto.kind === 'currency' &&
      (intent.kind === 'list_payments' ||
        intent.kind === 'payment_examples' ||
        intent.kind === 'upsert_payment' ||
        intent.kind === 'delete_payment' ||
        intent.kind === 'chat' ||
        intent.kind === 'help')
    ) {
      intent = veto;
      geminiReply = undefined;
    }
    // Créditos IA never become cancel_confirm (“Cerré el flujo”).
    if (
      veto.kind === 'read_ai_credits' &&
      (intent.kind === 'cancel_confirm' ||
        intent.kind === 'chat' ||
        intent.kind === 'help' ||
        intent.kind === 'unsupported' ||
        intent.kind === 'register')
    ) {
      intent = veto;
      geminiReply = undefined;
    }
  }

  if (intent.kind === 'confirm_apply') {
    // Verbal confirm only applies when the client sends the pending token (exactly one).
    if (body.confirmToken) {
      const result = await applyConfirm({
        userId: user.id,
        shops: membership.list,
        token: body.confirmToken,
      });
      return json(
        req,
        withResult(
          {
            ...baseAuth,
            selectedComercioId: shop.comercioId,
            proposalResolved: 'applied',
            chips: suggestBusinessChips({
              phase: 'after_apply',
              shop,
              result,
            }),
          },
          result,
        ),
      );
    }
    return json(req, {
      ...baseAuth,
      selectedComercioId: shop.comercioId,
      text: 'No hay un cambio pendiente claro para confirmar. Toca *Confirmar* en la tarjetita ✅ (o pide el cambio otra vez).',
      chips: [
        { id: 'cancel', label: '❌ Cancelar', text: 'cancelar' },
        { id: 'menu', label: '📋 Ver menú', text: 'ver menú' },
        { id: 'orders', label: '🧾 Pedidos', text: 'pedidos' },
      ],
    });
  }
  if (intent.kind === 'cancel_confirm') {
    if (body.confirmToken) {
      cancelConfirm({
        userId: user.id,
        shops: membership.list,
        token: body.confirmToken,
      });
    }
    return json(req, {
      ...baseAuth,
      selectedComercioId: shop.comercioId,
      text: 'Cambio cancelado. No toqué nada.',
      proposal: null,
      proposalResolved: 'cancelled',
      showNewBusiness: false,
      showBusinessSetup: false,
      chips: suggestBusinessChips({ phase: 'after_cancel', shop }),
    });
  }
  if (intent.kind === 'list_shops') {
    const names = membership.list.map((c) => c.nombre);
    const lines =
      names.length === 0
        ? 'Aún no tienes negocios en esta cuenta.'
        : names.length === 1
          ? `Tienes *1* negocio en esta cuenta:\n• *${names[0]}*`
          : `Tienes *${names.length}* negocios en esta cuenta:\n${names.map((n) => `• *${n}*`).join('\n')}`;
    return json(req, {
      ...baseAuth,
      selectedComercioId: shop.comercioId,
      text: `${lines}\n\nEsto es solo consulta — no abrí el formulario de registro. Si quieres *crear otro*, dime “registrar otro negocio”.`,
      showNewBusiness: false,
      showBusinessSetup: false,
      chips: suggestBusinessChips({ phase: 'turn', shop, intent: { kind: 'help' } }),
    });
  }

  // Safe multi: reads first, then at most ONE write proposal (honest: no phantom "segunda parte").
  let result: BusinessToolResult;
  if (multiIntents.length >= 2) {
    const chunks = splitMultiUtterance(lastUser!.text);
    const paired = multiIntents.map((step, i) => ({
      step,
      text: chunks.length >= 2 ? chunks[Math.min(i, chunks.length - 1)]! : lastUser!.text,
    }));
    const reads = paired.filter((p) => !isWriteBusinessIntent(p.step));
    const writes = paired.filter((p) => isWriteBusinessIntent(p.step));
    const firstWrite = writes[0] ? [writes[0]] : [];
    const ordered = [...reads, ...firstWrite].slice(0, 3);
    const parts: BusinessToolResult[] = [];
    for (const item of ordered) {
      parts.push(
        await executeBusinessIntent({
          intent: item.step,
          userId: user.id,
          shop,
          userText: item.text,
          conversationHint: payload?.conversationHint,
          history: asChatHistory(body.messages),
        }),
      );
    }
    const deferred = writes[1];
    const firstProposal = parts.find((p) => p.proposal)?.proposal;
    const deferredText = deferred?.text.trim().replace(/[.!?¡¿]+$/g, '') || '';
    const extraWrite = deferred
      ? firstProposal
        ? `\n\nTambién pediste *${deferredText}*. Son dos cambios: primero confirma o cancela este, y te dejo un botón para preparar el otro.`
        : `\n\nTambién pediste *${deferredText}*, pero no lo preparé todavía. Pídemelo de nuevo cuando quieras.`
      : '';
    result = {
      text: parts.map((p) => p.text).join('\n\n') + extraWrite,
      proposal:
        firstProposal && deferredText
          ? { ...firstProposal, followUpText: deferredText.slice(0, 160) }
          : firstProposal,
      productsSample: parts.find((p) => p.productsSample)?.productsSample,
      menuView: parts.find((p) => p.menuView)?.menuView,
      showAccountCard: parts.find((p) => p.showAccountCard)?.showAccountCard,
      ordersView: parts.find((p) => p.ordersView)?.ordersView,
      metricsView: parts.find((p) => p.metricsView)?.metricsView,
      analyticsView: parts.find((p) => p.analyticsView)?.analyticsView,
      customersView: parts.find((p) => p.customersView)?.customersView,
      paymentsView: parts.find((p) => p.paymentsView)?.paymentsView,
      card: parts.find((p) => p.proposal && p.card)?.card ?? parts.find((p) => p.card)?.card,
      imageUrl: parts.find((p) => p.imageUrl)?.imageUrl,
      fileAttachment: parts.find((p) => p.fileAttachment)?.fileAttachment,
      auditId: parts.find((p) => p.auditId)?.auditId,
    };
    intent = ordered.find((p) => isWriteBusinessIntent(p.step))?.step || ordered[ordered.length - 1]?.step || intent;
  } else {
    result = await executeBusinessIntent({
      intent,
      userId: user.id,
      shop,
      userText: lastUser!.text,
      conversationHint: payload?.conversationHint,
      geminiReply,
      history: asChatHistory(body.messages),
    });
  }

  const chipIntent: BusinessIntent =
    intent.kind === 'chat' ||
    intent.kind === 'escalate_human' ||
    intent.kind === 'help' ||
    intent.kind === 'refuse_sensitive'
      ? { kind: 'help' }
      : intent;

  return json(
    req,
    withResult(
      {
        ...baseAuth,
        selectedComercioId: shop.comercioId,
        chips: suggestBusinessChips({
          phase: 'turn',
          shop,
          intent: chipIntent,
          result,
        }),
      },
      result,
    ),
  );
}
