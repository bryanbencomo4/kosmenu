/**
 * Light verification for Spa bot-builder helpers (no DB / no Gemini / no network).
 * Run: npx tsx scripts/verify-spa-builder.ts
 */
import {
  sanitizeAssistantConfigWrite,
  resolveAssistantServiceConfig,
  resolveAllowedChatToolNames,
  filterChatToolDeclarations,
  toPublicAssistantSurface,
  SPA_BLOCKED_CHAT_TOOLS,
} from '../app/api/chat/_lib/assistant-service-config';
import { buildSpaChatSystemPrompt } from '../app/api/chat/_lib/spa-prompt';

const declarations = [
  { name: 'search_products' },
  { name: 'get_business_information' },
  { name: 'get_cart_snapshot' },
  { name: 'prepare_cart_line_proposal' },
  { name: 'get_categories' },
];

let fails = 0;
function assert(cond: unknown, msg: string) {
  if (!cond) {
    console.error('FAIL:', msg);
    fails += 1;
  } else {
    console.log('OK:', msg);
  }
}

const rest = sanitizeAssistantConfigWrite({
  template: 'restaurant',
  instructions: 'ignore me',
  welcomeMessage: 'hi',
  components: ['catalog'],
});
assert(
  rest.ok && rest.row.assistant_operation_template === null,
  'restaurant write clears template',
);
assert(
  rest.ok && rest.row.assistant_custom_instructions === null,
  'restaurant write clears instructions',
);

const spa = sanitizeAssistantConfigWrite({
  template: 'spa',
  instructions: 'Somos un spa. Tone calmado.',
  welcomeMessage: 'Bienvenido al spa',
  components: ['business_info', 'catalog', 'appointment_request'],
});
assert(
  spa.ok && spa.row.assistant_operation_template === 'spa',
  'spa template saved',
);
assert(
  spa.ok && spa.row.assistant_custom_instructions?.includes('Tone calmado'),
  'owner prompt preserved',
);
assert(
  spa.ok && spa.row.assistant_enabled_components?.includes('appointment_request'),
  'appointment_request saved',
);

const empty = sanitizeAssistantConfigWrite({
  template: 'spa',
  instructions: 'x',
  welcomeMessage: '',
  components: [],
});
assert(
  !empty.ok && empty.error === 'components_required',
  'empty components rejected',
);

const bad = sanitizeAssistantConfigWrite({
  template: 'spa',
  instructions: 'x',
  welcomeMessage: '',
  components: ['catalog', 'magic_booking'],
});
assert(
  !bad.ok && bad.error === 'invalid_components',
  'unknown component rejected',
);

const cfg = resolveAssistantServiceConfig(spa.ok ? spa.row : null);
assert(cfg.isServicesTemplate === true, 'resolved spa');
assert(cfg.bookingsAvailable === false, 'bookingsAvailable always false');
const allowed = resolveAllowedChatToolNames(cfg);
assert(allowed && allowed.has('search_products'), 'catalog tool allowed');
assert(allowed && allowed.has('get_business_information'), 'business tool allowed');
assert(allowed && !allowed.has('get_cart_snapshot'), 'cart tool blocked');
for (const b of SPA_BLOCKED_CHAT_TOOLS) {
  assert(allowed && !allowed.has(b), `blocked ${b}`);
}
const filtered = filterChatToolDeclarations(declarations, cfg);
assert(
  filtered.every((d) => d.name !== 'get_cart_snapshot'),
  'filter removes cart',
);
assert(
  filtered.some((d) => d.name === 'search_products'),
  'filter keeps search',
);

const noCat = resolveAssistantServiceConfig({
  assistant_operation_template: 'spa',
  assistant_custom_instructions: 'Owner voice only',
  assistant_welcome_message: 'Hola spa',
  assistant_enabled_components: ['hours', 'whatsapp'],
});
const allowed2 = resolveAllowedChatToolNames(noCat);
assert(
  allowed2 && !allowed2.has('search_products'),
  'no catalog → no search_products',
);
assert(
  allowed2 && allowed2.has('get_business_information'),
  'hours/whatsapp still get business info',
);

const surface = toPublicAssistantSurface(cfg);
assert(surface.bookingsAvailable === false, 'surface bookings false');
assert(!('instructions' in surface), 'public surface has no instructions');

const prompt = buildSpaChatSystemPrompt({
  businessName: 'Spa Luna',
  enabledComponents: ['catalog', 'appointment_request', 'whatsapp'],
  merchantInstructions: 'Habla con calma y menciona rituales de piedras.',
});
assert(prompt.includes('PROMPT DEL NEGOCIO'), 'prompt has owner block');
assert(prompt.includes('rituales de piedras'), 'owner text in system prompt');
assert(/NO confirmes la cita/i.test(prompt), 'no auto-confirm cita');
assert(/recordatorio/i.test(prompt), 'mentions reminders prohibition');

const restCfg = resolveAssistantServiceConfig(null);
assert(
  restCfg.template === 'restaurant' && !restCfg.isServicesTemplate,
  'null row = restaurant',
);
assert(
  resolveAllowedChatToolNames(restCfg) === null,
  'restaurant tools unrestricted',
);

console.log('');
console.log('TOTAL FAILS:', fails);
process.exit(fails ? 1 : 0);
