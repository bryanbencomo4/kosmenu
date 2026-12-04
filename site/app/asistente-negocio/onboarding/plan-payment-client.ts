'use client';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { prepareMenuPhoto } from './prepare-menu-photo';
import {
  chatPaymentMethods,
  fallbackMethods,
  mapBillingError,
  methodFromRow,
  planFromRow,
  submissionFromRow,
  type PaymentMethod,
  type PaymentSubmission,
  type PlanOption,
} from './plan-payment-lib';

/**
 * Supabase client that acts as the signed-in owner (their bearer), exactly like the app: every
 * rule (ownership, one pending payment, receipt folder) is enforced by the database, not here.
 */
function ownerClient(token: string): SupabaseClient | null {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const anon = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anon || !token) return null;
  return createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

export type PlanCheckout = {
  plans: PlanOption[];
  methods: PaymentMethod[];
  bcvRate: number | null;
  /** The payment waiting for review, if any. */
  pending: PaymentSubmission | null;
  /** The newest one (approved / rejected / pending). */
  latest: PaymentSubmission | null;
  active: boolean;
};

/** Built-in prices if the plans table cannot be read (same as the published ones). */
const FALLBACK_PLANS: PlanOption[] = [
  { code: 'menu_monthly', name: 'Menú Digital Mensual', priceUsd: 10, interval: 'month' },
  { code: 'menu_yearly', name: 'Menú Digital Anual', priceUsd: 90, interval: 'year' },
];

export async function loadPlanCheckout(token: string, comercioId: string): Promise<PlanCheckout | null> {
  const sb = ownerClient(token);
  if (!sb) return null;

  const [plansRes, methodsRes, rateRes, subsRes, shopRes] = await Promise.all([
    sb.from('plans').select('code,name,price_amount,billing_interval').eq('is_active', true),
    sb.from('payment_methods').select('*').order('sort_order', { ascending: true }),
    sb.from('global_market_rates').select('bcv_rate').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    sb
      .from('payment_submissions')
      .select('id,method_code,status,amount_usd,months,reference,review_note')
      .eq('business_id', comercioId)
      .order('created_at', { ascending: false })
      .limit(8),
    sb.from('comercios').select('en_linea').eq('id', comercioId).maybeSingle(),
  ]);

  const plans = (plansRes.data || [])
    .map((r) => planFromRow(r as Record<string, unknown>))
    .filter((p): p is PlanOption => !!p)
    .sort((a, b) => a.priceUsd - b.priceUsd);
  const methodRows = (methodsRes.data || []).map((r) => methodFromRow(r as Record<string, unknown>));
  const methods = chatPaymentMethods(methodRows.length ? methodRows : fallbackMethods());
  const rate = Number((rateRes.data as { bcv_rate?: unknown } | null)?.bcv_rate);
  const subs = (subsRes.data || []).map((r) => submissionFromRow(r as Record<string, unknown>));

  return {
    plans: plans.length ? plans : FALLBACK_PLANS,
    methods,
    bcvRate: Number.isFinite(rate) && rate > 0 ? rate : null,
    pending: subs.find((s) => s.status === 'pending') ?? null,
    latest: subs[0] ?? null,
    active: (shopRes.data as { en_linea?: unknown } | null)?.en_linea === true,
  };
}

/** Re-reads the newest payment and whether the menu is already public (polled while in review). */
export async function loadPaymentStatus(
  token: string,
  comercioId: string,
): Promise<{ latest: PaymentSubmission | null; active: boolean } | null> {
  const sb = ownerClient(token);
  if (!sb) return null;
  const [subsRes, shopRes] = await Promise.all([
    sb
      .from('payment_submissions')
      .select('id,method_code,status,amount_usd,months,reference,review_note')
      .eq('business_id', comercioId)
      .order('created_at', { ascending: false })
      .limit(1),
    sb.from('comercios').select('en_linea').eq('id', comercioId).maybeSingle(),
  ]);
  if (subsRes.error) return null;
  const row = (subsRes.data || [])[0];
  return {
    latest: row ? submissionFromRow(row as Record<string, unknown>) : null,
    active: (shopRes.data as { en_linea?: unknown } | null)?.en_linea === true,
  };
}

function safeStem(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return base.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'comprobante';
}

/** Compresses and uploads the receipt to the owner's folder; returns the storage path. */
export async function uploadReceipt(
  token: string,
  comercioId: string,
  file: File,
): Promise<{ ok: true; path: string } | { ok: false; text: string }> {
  const sb = ownerClient(token);
  if (!sb) return { ok: false, text: 'Tu sesión venció 🔐 Vuelve a entrar y seguimos.' };
  let ready: File;
  try {
    ready = await prepareMenuPhoto(file);
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : 'No pude abrir ese comprobante. Prueba con otra foto.' };
  }
  const ext = ready.type === 'application/pdf' ? 'pdf' : ready.type.includes('png') ? 'png' : ready.type.includes('webp') ? 'webp' : 'jpg';
  const path = `${comercioId}/${Date.now()}_${safeStem(file.name)}.${ext}`;
  const { error } = await sb.storage.from('comprobantes-suscripcion').upload(path, ready, { contentType: ready.type, upsert: false });
  if (error) return { ok: false, text: 'No pude subir el comprobante 😅 Intenta de nuevo.' };
  return { ok: true, path };
}

export async function submitManualPayment(
  token: string,
  params: {
    comercioId: string;
    methodCode: string;
    planCode: PlanOption['code'];
    months: number;
    reference: string;
    payerName: string;
    receiptPath: string | null;
    declaredAmount: number | null;
    declaredCurrency: string | null;
  },
): Promise<{ ok: true; submission: PaymentSubmission } | { ok: false; text: string }> {
  const sb = ownerClient(token);
  if (!sb) return { ok: false, text: 'Tu sesión venció 🔐 Vuelve a entrar y seguimos.' };
  const { data, error } = await sb.rpc('submit_manual_payment', {
    p_business_id: params.comercioId,
    p_method_code: params.methodCode,
    p_months: params.months,
    p_plan_code: params.planCode,
    p_reference: params.reference.trim() || null,
    p_payer_name: params.payerName.trim() || null,
    p_receipt_path: params.receiptPath,
    p_advisor_code: null,
    p_declared_amount: params.declaredAmount,
    p_declared_currency: params.declaredCurrency,
  });
  if (error) return { ok: false, text: mapBillingError(error) };
  const d = (data || {}) as Record<string, unknown>;
  const submissionId = String(d.submission_id || '');
  if (submissionId) {
    // Best effort, like the app: the "we received your payment" email.
    void fetch('/api/billing/payment-notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ submissionId, kind: 'received' }),
    }).catch(() => undefined);
  }
  return {
    ok: true,
    submission: {
      id: submissionId,
      methodCode: params.methodCode,
      status: String(d.status || 'pending'),
      amountUsd: Number(d.amount_usd) || 0,
      months: params.months,
      reference: params.reference.trim() || null,
      reviewNote: null,
    },
  };
}

export async function redeemGiftCard(
  token: string,
  comercioId: string,
  code: string,
): Promise<{ ok: true; months: number } | { ok: false; text: string }> {
  const sb = ownerClient(token);
  if (!sb) return { ok: false, text: 'Tu sesión venció 🔐 Vuelve a entrar y seguimos.' };
  const { data, error } = await sb.rpc('redeem_gift_card', { p_code: code.trim(), p_business_id: comercioId });
  if (error) return { ok: false, text: mapBillingError(error) };
  const months = Number((data as { months?: unknown } | null)?.months);
  return { ok: true, months: Number.isFinite(months) && months > 0 ? months : 1 };
}
