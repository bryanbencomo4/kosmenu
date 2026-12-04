/**
 * Rebuild docs/QA/plan-cobertura-503.csv from matriz-503.csv + veredictos conocidos.
 * Preserves priority/expected/channel/surface from the current plan when present.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const qa = path.join(root, 'docs', 'QA');

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

function esc(s) {
  s = String(s ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const matriz = fs.readFileSync(path.join(qa, 'matriz-503.csv'), 'utf8').trim().split(/\r?\n/);
const planNow = fs.readFileSync(path.join(qa, 'plan-cobertura-503.csv'), 'utf8').trim().split(/\r?\n/);
const planHeader = parseCsvLine(planNow[0]);
const planById = new Map();
for (const line of planNow.slice(1)) {
  const cols = parseCsvLine(line);
  const row = Object.fromEntries(planHeader.map((h, i) => [h, cols[i] ?? '']));
  planById.set(row.id, row);
}

const verifiedGap = {
  A468: 'ok_determinista',
  A469: 'ok_determinista_ubicacion_y_foto_turn',
  A470: 'ok_determinista',
  A471: 'ok_e2e_canje',
  A472: 'ok_e2e_canje_api_redeem',
  A473: 'ok_h6a_shortlink_emit_redeem_dryrun',
  A474: 'ok_determinista',
  A483: 'ok_h1_landing',
  A484: 'ok_h1_register_url',
  A485: 'ok_h1_panel_login',
  A487: 'ok_h1_soporte',
  A488: 'ok_h1_kit_redirect',
  A491: 'ok_h1_apk',
  A492: 'ok_h1_legal',
  A244: 'ok_h2_list_menu_dryrun',
  A254: 'ok_h2_set_price_propose_confirm',
  A255: 'ok_h2_set_availability_propose_confirm',
  A258: 'ok_h2_create_product_propose_confirm',
  A259: 'ok_h2_update_product_propose_confirm',
  A260: 'ok_h2_delete_product_propose_confirm',
  A261: 'ok_h2_create_category_propose_confirm',
  A262: 'ok_h2_update_category_propose_confirm',
  A263: 'ok_h2_delete_category_propose_confirm',
  A245: 'ok_h3_read_hours_dryrun',
  A246: 'ok_h3_orders_list_detail_dryrun',
  A251: 'ok_h3_confirm_reject_proposal_replay',
  A256: 'ok_h3_set_hours_propose_confirm',
  A257: 'ok_h3_set_en_linea_propose_confirm',
  A268: 'ok_h3_set_order_status_propose_confirm',
  A272: 'ok_h3_set_delivery_tarifa_zonas',
  A267: 'ok_h4_set_tasa_propose_confirm',
  A269: 'ok_h4_upsert_payment_propose_confirm',
  A270: 'ok_h4_delete_payment_propose_confirm',
  A274: 'ok_h4_upsert_promo_propose_confirm',
  A275: 'ok_h4_toggle_promo_propose_confirm',
  A276: 'ok_h4_delete_promo_propose_confirm',
  A278: 'ok_h4_invite_staff_simulate_confirm',
  A279: 'ok_h4_revoke_staff_propose_confirm',
  A283: 'ok_h4_refuse_sensitive',
  A001: 'ok_h5_needs_auth_login_url',
  A008: 'ok_h5_select_comercio_membership',
  A010: 'ok_h5_session_revoke',
  A011: 'ok_h5_next_path_sanitize',
  A249: 'ok_h5_account_guide_no_secrets',
  A502: 'ok_h5_asistente_auth_gate',
  A503: 'ok_h5_asistente_authorized_chat',
  A247: 'ok_h6b_home_metrics_fixture',
  A248: 'ok_h6b_customers_masked_fixture',
  A264: 'ok_h6b_upsell_badge_propose_confirm',
  A273: 'ok_h6b_product_options_propose_confirm',
  A277: 'ok_h6b_profile_propose_confirm',
  A280: 'ok_h6b_share_menu_official_url',
  A265: 'ok_h6c_set_product_image_propose_confirm',
  A266: 'ok_h6c_clear_product_image_propose_confirm',
};
const verified = new Set(Object.keys(verifiedGap));

const mHeader = parseCsvLine(matriz[0]);
const lines = [
  ['id', 'surface', 'area', 'action', 'assistant', 'channel', 'expected', 'priority', 'gap', 'web_exists', 'veredicto', 'personas'].join(','),
];

for (const line of matriz.slice(1)) {
  const c = parseCsvLine(line);
  const m = Object.fromEntries(mHeader.map((h, i) => [h, c[i] ?? '']));
  const prev = planById.get(m.id) || {};
  const id = m.id;
  let gap = prev.gap || 'pendiente';
  let veredicto = 'pendiente';
  if (verifiedGap[id]) {
    gap = verifiedGap[id];
    veredicto = verified.has(id) ? 'verificada' : 'pendiente';
  }
  const surface = prev.surface || (m.asistente === 'business' ? 'merchant' : 'consumer');
  // Module priorities (FASE plan): P4 prospectos A483–A503, etc.
  let priority = prev.priority || '9';
  let expected = prev.expected || m.capacidad || '';
  let channel = prev.channel || m.canal || '';
  if (/^A(48[3-9]|49\d|50[0-3])$/.test(id)) {
    priority = '4';
    channel = channel || 'whatsapp';
    if (id === 'A502' || id === 'A503') expected = 'bot_capability';
    else if (/^A(49[4-9]|50[01])$/.test(id)) expected = 'redirect';
    else expected = expected === 'ui_only' || !expected ? 'guided' : expected;
  }
  lines.push(
    [
      id,
      surface,
      m.area,
      m.accion,
      m.asistente,
      channel,
      expected,
      priority,
      gap,
      prev.web_exists || 'true',
      veredicto,
      (m.perfiles || '').replace(/\|/g, ','),
    ]
      .map(esc)
      .join(','),
  );
}

fs.writeFileSync(path.join(qa, 'plan-cobertura-503.csv'), `${lines.join('\n')}\n`);
console.log('rows', lines.length - 1);
for (const id of ['A468', 'A473', 'A483', 'A488', 'A492']) {
  console.log(lines.find((l) => l.startsWith(`${id},`)));
}
