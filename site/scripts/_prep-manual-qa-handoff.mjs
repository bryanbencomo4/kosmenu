/**
 * Prep manual QA: resolve slug, ensure supervision chat exists with order-like text.
 * Preview only.
 */
import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertAuditWriteTargetAllowed,
  isProductionSupabaseUrl,
} from './_lib/audit-prod-write-gate.mjs';

const ROOT = join(process.cwd(), '..');
const STATE = JSON.parse(
  readFileSync(join(ROOT, 'docs/audit/qa-isolated-state.json'), 'utf8'),
);
const TRUENO = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';

function loadEnv(p) {
  const into = {};
  if (!existsSync(p)) return into;
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    )
      v = v.slice(1, -1);
    into[t.slice(0, i).trim()] = v;
  }
  return into;
}

async function main() {
  if (STATE.comercioId === TRUENO) throw new Error('trueno');
  const local = loadEnv(join(ROOT, '.env.preview.local'));
  const keys = loadEnv(join(ROOT, '.env.preview.keys'));
  const url = local.NEXT_PUBLIC_SUPABASE_URL || '';
  if (isProductionSupabaseUrl(url)) throw new Error('prod');
  assertAuditWriteTargetAllowed(url);
  const admin = createClient(url, keys.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  const { data: shop, error } = await admin
    .from('comercios')
    .select('id,nombre,slug,en_linea')
    .eq('id', STATE.comercioId)
    .maybeSingle();
  if (error || !shop) throw new Error(error?.message || 'shop_missing');

  let { data: conv } = await admin
    .from('chat_conversations')
    .select('id,status,comercio_id,consumer_display_name,last_message_preview')
    .eq('comercio_id', shop.id)
    .order('last_message_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!conv) {
    const sessionHash = `qa_manual_${Date.now().toString(36)}`;
    const ins = await admin
      .from('chat_conversations')
      .insert({
        comercio_id: shop.id,
        consumer_session_hash: sessionHash,
        status: 'human_handling',
        consumer_display_name: 'QA Manual Cliente',
        last_message_preview: 'Quiero 2 Margarita grandes y 1 Coca-Cola',
        last_message_at: new Date().toISOString(),
        unread_merchant_count: 1,
      })
      .select('id,status,comercio_id,consumer_display_name,last_message_preview')
      .maybeSingle();
    if (ins.error) throw new Error(ins.error.message);
    conv = ins.data;
    await admin.from('chat_messages').insert([
      {
        conversation_id: conv.id,
        comercio_id: shop.id,
        role: 'consumer',
        body: 'Hola, quiero 2 Margarita grandes y 1 Coca-Cola para delivery',
        seq: 1,
      },
      {
        conversation_id: conv.id,
        comercio_id: shop.id,
        role: 'assistant',
        body: '¡Perfecto! Puedo ayudarte con eso.',
        seq: 2,
      },
    ]);
  } else {
    // Ensure latest consumer line has order-like text for handoff extractor.
    const { data: last } = await admin
      .from('chat_messages')
      .select('id,seq,role,body')
      .eq('conversation_id', conv.id)
      .order('seq', { ascending: false })
      .limit(1)
      .maybeSingle();
    const seq = Number(last?.seq || 0) + 1;
    await admin.from('chat_messages').insert({
      conversation_id: conv.id,
      comercio_id: shop.id,
      role: 'consumer',
      body: 'Quiero 2 Margarita grandes y 1 Coca-Cola para delivery',
      seq,
    });
    await admin
      .from('chat_conversations')
      .update({
        last_message_preview: 'Quiero 2 Margarita grandes y 1 Coca-Cola',
        last_message_at: new Date().toISOString(),
        status: 'human_handling',
      })
      .eq('id', conv.id);
  }

  const out = {
    at: new Date().toISOString(),
    commit: 'e342243',
    previewRef: 'gsfxqzvmyzjjgpigrste',
    qaEmail: STATE.qaEmail,
    qaPassword: 'QaChatbot2026!Safe',
    shop: {
      id: shop.id,
      nombre: shop.nombre,
      slug: shop.slug,
    },
    conversationId: conv.id,
    urls: {
      nextBase: 'http://127.0.0.1:3024',
      menuChatbot: `http://127.0.0.1:3024/v/${shop.slug}?chatbot=1`,
      menuDirect: `http://127.0.0.1:3024/v/${shop.slug}`,
      businessNext: 'http://127.0.0.1:3024/asistente-negocio',
      businessFlutter: 'http://127.0.0.1:5000/asistente',
      panelInbox: 'http://127.0.0.1:3024/panel/conversaciones',
      panelConversation: `http://127.0.0.1:3024/panel/conversaciones/${conv.id}`,
      panelLogin: `http://127.0.0.1:3024/panel/login?next=${encodeURIComponent(`/panel/conversaciones/${conv.id}`)}`,
    },
  };
  mkdirSync(join(ROOT, 'docs/audit'), { recursive: true });
  const path = join(ROOT, 'docs/audit/manual-qa-access.json');
  writeFileSync(path, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
