/**
 * Server-side QA for Trueno pedidos por encargo.
 */
import { createClient } from '@supabase/supabase-js';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Use compiled path via vitest/tsx alternative: dynamic import of built modules fails;
// keep pure fetch + supabase checks here.

const ID = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const BASE = process.env.QA_BASE_URL || 'http://127.0.0.1:3000';
const ENCARGO_ID = '569d1212-2924-4da1-a566-c44e65f9c112';
const READY_ID = 'c1751f38-351a-4add-9a53-1c56ebe54d0a';

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const sb = createClient(url, key, { auth: { persistSession: false } });

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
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
  for (let i = 0; i < 90; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/menu/pizzas-el-trueno`);
      if (res.ok || res.status === 404 || res.status === 500) {
        if (res.ok) return;
        const text = await res.text();
        console.log('menu status', res.status, text.slice(0, 200));
        if (res.status !== 500) return;
      }
    } catch (e) {
      if (i % 10 === 0) console.log('waiting server...', e.message);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('dev server not ready');
}

async function main() {
  await waitReady();
  console.log('server ready', BASE);

  const menuRes = await fetch(`${BASE}/api/menu/pizzas-el-trueno`);
  assert(menuRes.ok, `menu ${menuRes.status}`);
  const menuJson = await menuRes.json();
  const comercio =
    menuJson?.data?.comercio ??
    menuJson?.comercio ??
    menuJson?.data ??
    null;
  assert(comercio, 'no comercio in menu payload');
  assert(comercio.encargo?.activo === true, `public encargo missing: ${JSON.stringify(comercio.encargo)}`);
  console.log('✓ public encargo', comercio.encargo);

  const { data: products } = await sb
    .from('productos')
    .select('id,nombre,precio,opciones_menu')
    .in('id', [ENCARGO_ID, READY_ID]);
  const encargoProduct = products.find((p) => p.id === ENCARGO_ID);
  const readyProduct = products.find((p) => p.id === READY_ID);
  assert(encargoProduct?.opciones_menu?.encargo?.activo === true, 'Nápoles not encargo');
  assert(!readyProduct?.opciones_menu?.encargo?.activo, 'Quesillo should be ready');
  console.log('✓ product flags in DB');

  const fecha = addDaysYmd(caracasYmd(), Number(comercio.encargo.antelacion_dias || 1));
  const hora = '12:00';
  const sizeGroup = (encargoProduct.opciones_menu?.grupos || []).find((g) => /tamaño/i.test(g.nombre || ''));
  const sizeOption =
    (sizeGroup?.opciones || []).find((o) => o.predeterminada) || (sizeGroup?.opciones || [])[0];
  assert(sizeGroup && sizeOption, 'Especial Nápoles missing size options');
  const encargoSelection = {
    grupos: { [sizeGroup.id]: [sizeOption.id] },
    encargo: { fecha, hora },
  };

  const orderBody = {
    comercioId: ID,
    clientName: 'QA Encargo Trueno',
    clientWhatsapp: '584141111111',
    currency: 'USD',
    exchangeRate: 1,
    costoDelivery: 0,
    delivery: { mode: 'pickup' },
    paymentMethod: { nombre: 'Efectivo' },
    orderNotes: 'QA pedidos por encargo — borrar ok',
    items: [
      {
        product_id: ENCARGO_ID,
        nombre: encargoProduct.nombre,
        cantidad: 1,
        precio: Number(encargoProduct.precio) + Number(sizeOption.precio || 0),
        opciones: encargoSelection,
      },
      {
        product_id: READY_ID,
        nombre: readyProduct.nombre,
        cantidad: 1,
        precio: Number(readyProduct.precio),
        opciones: {},
      },
    ],
  };

  const orderRes = await fetch(`${BASE}/api/orders`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-idempotency-key': `qa-encargo-${Date.now()}`,
    },
    body: JSON.stringify(orderBody),
  });
  const orderJson = await orderRes.json().catch(() => ({}));
  if (!orderRes.ok) {
    console.error('order failed', orderRes.status, JSON.stringify(orderJson, null, 2));
    throw new Error('order POST failed');
  }
  const orderId = orderJson?.data?.orderId ?? orderJson?.orderId ?? orderJson?.data?.pedido?.id;
  console.log('✓ mixed cart order', orderId || orderJson);

  const detalles = orderJson?.data?.detalles ?? orderJson?.detalles;
  if (detalles?.encargo_lineas || detalles?.encargo_pago) {
    console.log('✓ encargo_pago', detalles.encargo_pago);
    console.log('✓ encargo_lineas', detalles.encargo_lineas);
  } else {
    // fetch from DB
    const { data: pedido } = await sb
      .from('pedidos')
      .select('id,detalles')
      .eq('comercio_id', ID)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    console.log('latest pedido encargo_pago', pedido?.detalles?.encargo_pago);
    console.log('latest pedido encargo_lineas', pedido?.detalles?.encargo_lineas);
    assert(pedido?.detalles?.encargo_lineas?.length > 0, 'missing encargo_lineas on pedido');
    assert(pedido?.detalles?.encargo_pago?.cobro === 'adelanto', 'expected adelanto cobro');
  }

  const badRes = await fetch(`${BASE}/api/orders`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-idempotency-key': `qa-encargo-bad-${Date.now()}`,
    },
    body: JSON.stringify({
      ...orderBody,
      items: [
        {
          product_id: ENCARGO_ID,
          nombre: encargoProduct.nombre,
          cantidad: 1,
          precio: Number(encargoProduct.precio),
          opciones: { grupos: encargoSelection.grupos },
        },
      ],
    }),
  });
  const badJson = await badRes.json().catch(() => ({}));
  assert(badRes.status === 400, `expected 400 without date, got ${badRes.status}`);
  assert(/encargo|fecha/i.test(JSON.stringify(badJson)), `unexpected error ${JSON.stringify(badJson)}`);
  console.log('✓ rejects missing datetime');

  // Capacity overflow: capacidad_diaria=5 — place 5 more units then 6th should fail
  // Use unique hours; capacity is by date not time.
  const fillBody = {
    ...orderBody,
    items: [
      {
        product_id: ENCARGO_ID,
        nombre: encargoProduct.nombre,
        cantidad: 5,
        precio: Number(encargoProduct.precio) + Number(sizeOption.precio || 0),
        opciones: { ...encargoSelection, encargo: { fecha, hora: '13:00' } },
      },
    ],
  };
  // First check remaining capacity by counting
  const { data: recent } = await sb
    .from('pedidos')
    .select('detalles')
    .eq('comercio_id', ID)
    .gte('created_at', new Date(Date.now() - 1000 * 60 * 60 * 24 * 30).toISOString())
    .limit(200);
  let used = 0;
  for (const p of recent || []) {
    for (const item of p.detalles?.items || []) {
      const enc = item?.seleccion?.encargo || item?.opciones?.encargo;
      if (enc?.fecha === fecha) used += Math.max(1, Math.round(Number(item.cantidad) || 1));
    }
  }
  console.log('capacity used for', fecha, used, '/ 5');

  if (used < 5) {
    const need = 5 - used;
    const fillRes = await fetch(`${BASE}/api/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-idempotency-key': `qa-encargo-fill-${Date.now()}`,
      },
      body: JSON.stringify({
        ...fillBody,
        items: [{ ...fillBody.items[0], cantidad: need }],
      }),
    });
    const fillJson = await fillRes.json().catch(() => ({}));
    assert(fillRes.ok, `fill order failed ${fillRes.status} ${JSON.stringify(fillJson)}`);
    console.log('✓ filled capacity to limit');
  }

  const overflowRes = await fetch(`${BASE}/api/orders`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-idempotency-key': `qa-encargo-overflow-${Date.now()}`,
    },
    body: JSON.stringify({
      ...fillBody,
      items: [
        {
          ...fillBody.items[0],
          cantidad: 1,
          opciones: { ...encargoSelection, encargo: { fecha, hora: '14:00' } },
        },
      ],
    }),
  });
  const overflowJson = await overflowRes.json().catch(() => ({}));
  assert(overflowRes.status === 400, `expected capacity 400, got ${overflowRes.status} ${JSON.stringify(overflowJson)}`);
  assert(/cupo|capacity|encargo/i.test(JSON.stringify(overflowJson)), JSON.stringify(overflowJson));
  console.log('✓ rejects over capacity');

  console.log('\nALL SERVER QA PASSED');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
