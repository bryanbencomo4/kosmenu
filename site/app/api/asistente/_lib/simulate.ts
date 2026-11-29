/**
 * Deterministic discovery agent for tests / local — never calls Google.
 */

import type { DiscoveryRestaurantCard } from './tools';
import { executeDiscoveryTool, type DiscoveryToolContext } from './tools';
import { DISCOVERY_OFFICIAL_LINKS } from './prompt';

function norm(s: string) {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
}

/** Words that mean "I want to find food": those messages are always a directory search. */
const FOOD_SEARCH_RE =
  /\b(busco|buscar|comer|pedir|pido|antojo|antojos|recomiend\w*|recomienda|cerca|hambre|domicilio|delivery)\b/;

/**
 * The fallback used to answer EVERY non-search message with a restaurant search, so "¿cómo registro
 * mi negocio?" came back as a list of restaurants. Answer the other kinds of questions directly and
 * only search when the person is looking for food. Returns null for a real search.
 */
export function discoveryOffTopicReply(raw: string): string | null {
  const q = norm(raw);
  if (!q) return null;
  const wantsFood = FOOD_SEARCH_RE.test(q);

  if (/\b(contrasena|password|clave api|api key|token|otp|codigo de verificacion)\b/.test(q) &&
      /\b(dame|dime|envia|enviame|muestra|muestrame|revela|pasa)\b/.test(q)) {
    return `Eso no lo puedo compartir 🔒 Nunca doy contraseñas, tokens ni claves. Si necesitas tu acceso, entra a tu cuenta aquí: ${DISCOVERY_OFFICIAL_LINKS.panel}`;
  }

  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|hi|hello|gracias|muchas gracias|ok|listo)[!.?\s]*$/.test(q)) {
    return 'Hola 👋 Puedo ayudarte a encontrar restaurantes y comercios. Dime qué te antoja (pizza, hamburguesas, pollo…) y en qué zona estás.';
  }

  if (
    !wantsFood &&
    /\b(registr\w*|aparecer|aparezca|unirme|vender|mi (negocio|restaurante|local|emprendimiento|comercio|tienda)|abrir mi|crear mi|mi menu digital|menu digital para)\b/.test(q)
  ) {
    return `Tu negocio se registra tú mismo aquí: ${DISCOVERY_OFFICIAL_LINKS.register}\n\nSi antes quieres saber cómo funciona y cuánto cuesta: ${DISCOVERY_OFFICIAL_LINKS.info}`;
  }

  if (
    !wantsFood &&
    (/\b(renovar|renovacion|pagar mi plan|mi plan|membresia|vencimiento)\b/.test(q) ||
      /\b(cambiar|cambie|editar|modificar|actualizar|subir|bajar|quitar)\b.*\b(precio|precios|horario|horarios|foto|fotos|descripcion|menu|carta|tasa|productos?|platos?)\b/.test(q))
  ) {
    return `Eso lo gestiona el dueño desde su panel con su cuenta 🛠️ ${DISCOVERY_OFFICIAL_LINKS.panel}\n\nYo ayudo a encontrar comercios; desde aquí no puedo editar ningún negocio.`;
  }

  if (
    !wantsFood &&
    /\b(que es (el )?(menu xfa|elmenuxfa|el menu)|como funciona (el )?(menu|elmenuxfa|la plataforma)|cuanto cuesta (el )?(servicio|plataforma|menu)|planes y precios|planes de elmenuxfa|kit portamenu)\b/.test(q)
  ) {
    return `El Menú XFA es la plataforma de menú digital para restaurantes y comercios: tu menú con precios y pedidos en un enlace o QR. Más información aquí: ${DISCOVERY_OFFICIAL_LINKS.info}`;
  }

  return null;
}

export type SimulatedDiscoveryResult = {
  text: string;
  model: 'simulated';
  restaurants: DiscoveryRestaurantCard[];
  toolCalls: number;
  geminiHttpCalls: 0;
  skippedLlm: true;
  fallback?: boolean;
};

export async function runSimulatedDiscoveryAgent(params: {
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  ctx: DiscoveryToolContext;
}): Promise<SimulatedDiscoveryResult> {
  const last =
    [...params.messages].reverse().find((m) => m.role === 'user')?.text || '';
  const q = norm(last);

  // Not a search (greeting, registration, owner edits, platform info, secrets): answer that, no listing.
  const offTopic = discoveryOffTopicReply(last);
  if (offTopic) {
    return {
      text: offTopic,
      model: 'simulated',
      restaurants: [],
      toolCalls: 0,
      geminiHttpCalls: 0,
      skippedLlm: true,
    };
  }

  // Geo ask — no coords provided
  if (
    (q.includes('cerca') || q.includes('cerca de mi') || q.includes('cerca de mí')) &&
    params.ctx.lat == null &&
    params.ctx.lng == null &&
    !params.ctx.region
  ) {
    return {
      text: 'Para buscar cerca de ti necesito tu ubicación o una región (por ejemplo Táchira).',
      model: 'simulated',
      restaurants: [],
      toolCalls: 0,
      geminiHttpCalls: 0,
      skippedLlm: true,
    };
  }

  let toolName = 'search_restaurants';
  let args: Record<string, unknown> = { limit: params.ctx.pageSize ?? 24, offset: 0 };

  if (q.includes('pizza')) {
    args = { ...args, category: 'pizzas', query: 'pizza' };
  } else if (q.includes('hamburg') || q.includes('burger')) {
    args = { ...args, category: 'hamburguesas', query: 'hamburguesa' };
  } else if (q.includes('pollo')) {
    args = { ...args, query: 'pollo' };
  } else if (q.includes('cerca')) {
    args = {
      ...args,
      lat: params.ctx.lat,
      lng: params.ctx.lng,
      region: params.ctx.region,
    };
  } else if (q.includes('abierto') || q.includes('open')) {
    toolName = 'filter_restaurants';
    args = { ...args, openOnly: true, query: last };
  } else if (
    q.includes('xyznoexiste') ||
    q.includes('sin resultados') ||
    q.includes('empty')
  ) {
    args = { ...args, query: 'xyznoexisterestaurant999' };
  } else if (last.trim()) {
    args = { ...args, query: last.trim().slice(0, 80) };
  }

  const result = await executeDiscoveryTool(toolName, args, params.ctx);
  const restaurants = result.restaurants ?? [];

  let text = result.text || '';
  if (restaurants.length === 0) {
    text =
      'No encontré restaurantes con eso. Prueba otra categoría (pizzas, hamburguesas, pollo) o una zona.';
  } else {
    const names = restaurants
      .slice(0, 5)
      .map((r) => r.nombre)
      .join(', ');
    text = `Encontré estas opciones: ${names}.${restaurants.length > 5 ? ' Hay más en el carrusel.' : ''}`;
  }

  return {
    text,
    model: 'simulated',
    restaurants,
    toolCalls: 1,
    geminiHttpCalls: 0,
    skippedLlm: true,
  };
}

/** Alias used by Vitest / Playwright harnesses. */
export const runSimulatedDiscovery = runSimulatedDiscoveryAgent;
