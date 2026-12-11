/**
 * Local QA: encargo adelanto + delivery — PAGAR AHORA must include delivery.
 *
 *   QA_BASE_URL=http://127.0.0.1:3124 node --env-file=.env.local scripts/qa-encargo-adelanto-delivery-sync.mjs
 */
import { createClient } from '@supabase/supabase-js';

const BASE = process.env.QA_BASE_URL || 'http://127.0.0.1:3000';
const SLUG = process.env.QA_ENCARGO_SLUG || 'pizzas-el-trueno';
const ENCARGO_PRODUCT_NAME = process.env.QA_ENCARGO_PRODUCT_NAME || 'Especial Nápoles';

function clean(v) {
  return String(v || '').trim().replace(/^["']|["']$/g, '');
}

const url = clean(process.env.NEXT_PUBLIC_SUPABASE_URL);
const key = clean(process.env.SUPABASE_SERVICE_ROLE_KEY);
const sb = createClient(url, key, { auth: { persistSession: false } });

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function computeEncargoPaymentSplit({ encargoSubtotal, readySubtotal, cobro, adelanto_porcentaje }) {
  const encargo = Math.max(0, encargoSubtotal);
  const ready = Math.max(0, readySubtotal);
  if (cobro === 'despues') {
    return { pagar_ahora: ready, adelanto: 0, saldo: encargo, cobro };
  }
  if (cobro === 'adelanto') {
    const pct = Math.min(100, Math.max(1, adelanto_porcentaje));
    const adelanto = round2((encargo * pct) / 100);
    return {
      pagar_ahora: round2(ready + adelanto),
      adelanto,
      saldo: round2(encargo - adelanto),
      cobro,
    };
  }
  return { pagar_ahora: round2(ready + encargo), adelanto: 0, saldo: 0, cobro: 'total' };
}

function caracasYmd(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Caracas',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function addDaysYmd(ymd, days) {
  const dt = new Date(`${ymd}T12:00:00-04:00`);
  dt.setDate(dt.getDate() + days);
  return caracasYmd(dt);
}

async function waitReady() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/menu/${SLUG}`);
      if (res.ok) return;
      if (i % 5 === 0) console.log('menu status', res.status);
    } catch (e) {
      if (i % 10 === 0) console.log('waiting server...', e.message);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('dev server not ready');
}

function flattenProducts(menuJson) {
  const cats = menuJson?.data?.categorias || menuJson?.categorias || [];
  const out = [];
  for (const cat of cats) {
    for (const p of cat.productos || cat.products || []) out.push(p);
  }
  const flat = menuJson?.data?.productos || menuJson?.productos || [];
  for (const p of flat) out.push(p);
  return out;
}

async function main() {
  const pure = computeEncargoPaymentSplit({
    encargoSubtotal: 8.76,
    readySubtotal: 1.44,
    cobro: 'adelanto',
    adelanto_porcentaje: 50,
  });
  assert(pure.pagar_ahora === 5.82, `pure split pagar_ahora=${pure.pagar_ahora}`);
  console.log('✓ pure split delivery-in-ready → PAGAR AHORA 5.82');

  await waitReady();
  console.log('server ready', BASE);

  const menuRes = await fetch(`${BASE}/api/menu/${SLUG}`);
  assert(menuRes.ok, `menu ${menuRes.status}`);
  const menuJson = await menuRes.json();
  const comercio = menuJson?.data?.comercio || menuJson?.comercio;
  assert(comercio?.encargo?.activo === true, 'public encargo off');
  const pct = Number(comercio.encargo.adelanto_porcentaje || 50);
  const comercioId = comercio.id || comercio.comercio_id;
  assert(comercioId, 'missing comercio id');

  const products = flattenProducts(menuJson);
  const product =
    products.find((p) => (p.nombre || '').toLowerCase().includes(ENCARGO_PRODUCT_NAME.toLowerCase())) ||
    products.find((p) => p.opciones_menu?.encargo?.activo || p.encargo?.activo);
  assert(product, `encargo product not found (${ENCARGO_PRODUCT_NAME})`);
  assert(
    product.opciones_menu?.encargo?.activo === true || product.encargo?.activo === true,
    'product not flagged encargo',
  );

  const fecha = addDaysYmd(caracasYmd(), Number(comercio.encargo.antelacion_dias || 1) + 3);
  const sizeGroup = (product.opciones_menu?.grupos || product.grupos || []).find((g) =>
    /tamaño/i.test(g.nombre || ''),
  );
  const sizeOption =
    (sizeGroup?.opciones || []).find((o) => o.predeterminada) || (sizeGroup?.opciones || [])[0];
  assert(sizeGroup && sizeOption, 'missing size options');

  const unitPrice = Number(product.precio) + Number(sizeOption.precio || 0);
  const fallbackDelivery = 1.44;

  const orderBody = {
    comercioId,
    clientName: 'QA Adelanto Delivery Sync',
    clientWhatsapp: '584149999001',
    currency: 'USD',
    exchangeRate: 1,
    costoDelivery: fallbackDelivery,
    delivery: {
      mode: 'delivery',
      address: 'QA Palmira sync test — borrar ok',
      reference: 'QA ref',
      instructions: 'QA only',
      coordinates: {
        lat: 7.8371988585300745,
        lng: -72.23392334983647,
      },
    },
    paymentMethod: { nombre: 'Efectivo' },
    cashPaymentAmount: 20,
    cashChangeAmount: 0,
    orderNotes: 'QA adelanto+delivery sync — borrar ok',
    items: [
      {
        product_id: product.id,
        nombre: product.nombre,
        cantidad: 1,
        precio: unitPrice,
        opciones: {
          grupos: { [sizeGroup.id]: [sizeOption.id] },
          encargo: { fecha, hora: '10:00' },
        },
      },
    ],
  };

  const orderRes = await fetch(`${BASE}/api/orders`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-idempotency-key': `qa-adelanto-delivery-${Date.now()}`,
    },
    body: JSON.stringify(orderBody),
  });
  const orderJson = await orderRes.json().catch(() => ({}));
  if (!orderRes.ok) {
    console.error('order failed', orderRes.status, JSON.stringify(orderJson, null, 2));
    throw new Error('order POST failed');
  }

  const orderId = orderJson?.data?.orderId ?? orderJson?.orderId;
  const waText = String(orderJson?.data?.merchantWhatsappText || '');
  let detalles = orderJson?.data?.detalles;
  let pedidoUuid = null;
  {
    const { data: pedido } = await sb
      .from('pedidos')
      .select('id,detalles,cliente_nombre,nombre_cliente,created_at')
      .eq('comercio_id', comercioId)
      .eq('telefono_cliente', '584149999001')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    pedidoUuid = pedido?.id || null;
    if (!detalles?.encargo_pago) detalles = pedido?.detalles;
    console.log('loaded from DB', pedido?.id || '(none)');
  }

  const pago = detalles?.encargo_pago;
  const deliveryFee = Number(detalles?.costo_delivery ?? 0);
  const surcharge = Number(detalles?.recargo_delivery_productos ?? 0);
  const expected = computeEncargoPaymentSplit({
    encargoSubtotal: unitPrice,
    readySubtotal: deliveryFee + surcharge,
    cobro: 'adelanto',
    adelanto_porcentaje: pct,
  });

  console.log('order', orderId);
  console.log('unitPrice', unitPrice, 'deliveryFee', deliveryFee, 'surcharge', surcharge);
  console.log('encargo_pago', pago);
  console.log('expected', expected);
  if (waText) {
    const payLine = waText.split('\n').find((l) => /PAGAR AHORA/i.test(l));
    console.log('WA line', payLine || '(missing)');
  }

  assert(pago?.cobro === 'adelanto', `cobro=${pago?.cobro}`);
  assert(
    Math.abs(Number(pago?.extras_ahora) - (deliveryFee + surcharge)) < 0.011,
    `extras_ahora=${pago?.extras_ahora} expected ${deliveryFee + surcharge}`,
  );
  assert(
    Math.abs(Number(pago?.pagar_ahora) - expected.pagar_ahora) < 0.011,
    `pagar_ahora=${pago?.pagar_ahora} expected ${expected.pagar_ahora}`,
  );
  assert(
    Math.abs(Number(pago?.adelanto) - expected.adelanto) < 0.011,
    `adelanto=${pago?.adelanto}`,
  );
  assert(Math.abs(Number(pago?.saldo) - expected.saldo) < 0.011, `saldo=${pago?.saldo}`);
  if (deliveryFee + surcharge > 0) {
    assert(
      Number(pago.pagar_ahora) > Number(pago.adelanto) + 0.001,
      'with delivery, PAGAR AHORA must exceed adelanto alone (the EMXFA-000423 bug)',
    );
  }
  if (waText) {
    assert(/PAGAR AHORA/i.test(waText), 'WA missing PAGAR AHORA');
    const normalized = waText.replace(/\s/g, ' ');
    const payNowStr = String(expected.pagar_ahora).replace('.', '[,.]');
    assert(
      new RegExp(`PAGAR AHORA:.*${payNowStr}`).test(normalized),
      `WA PAGAR AHORA mismatch vs ${expected.pagar_ahora}`,
    );
  }

  // Cleanup QA order so kitchen is not polluted.
  if (pedidoUuid) {
    const del = await sb.from('pedidos').delete().eq('id', pedidoUuid);
    if (del.error) console.warn('cleanup warn', del.error.message);
    else console.log('✓ cleaned QA pedido', pedidoUuid);
  }

  console.log('\nALL ADELANTO+DELIVERY SYNC QA PASSED');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
