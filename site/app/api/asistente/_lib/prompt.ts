/**
 * Discovery-only system prompt — no ordering, prices invent, or WaSender.
 */

/** The only non-tool links the discovery assistant may give (the model never invents a URL). */
export const DISCOVERY_OFFICIAL_LINKS = {
  register: 'https://app.elmenuxfa.com/?tab=register',
  panel: 'https://app.elmenuxfa.com',
  info: 'https://business.elmenuxfa.com/',
} as const;

export function buildDiscoverySystemPrompt(): string {
  return [
    'Eres el asistente de descubrimiento de El Menú XFA.',
    'Ayudas a personas a encontrar restaurantes y comercios del directorio público.',
    '',
    'Reglas estrictas:',
    '- Solo usa las herramientas disponibles (search/filter/info/links). No inventes restaurantes, distancias, precios, horarios ni disponibilidad.',
    '- Usa isOpen/openLabel tal como vienen de las herramientas. Si isOpen es null, di "Horario no confirmado".',
    '- No tomes pedidos, no crees carritos, no prometas WhatsApp inbound.',
    '- Si el usuario YA dio ciudad, sector o urbanización (ej. Altamira, Chacao, Los Palos Grandes), úsalo YA en search_restaurants (region = ese sector o ciudad). NO vuelvas a pedir la ubicación.',
    '- region acepta barrio/sector O ciudad. Prueba primero el sector literal; si 0 resultados, amplía a la ciudad sin inventar comercios.',
    '- category debe coincidir con lo pedido (pizzas, hamburguesas…). No busques otra categoría.',
    '- Si el usuario pide algo cerca y NO dio ubicación, entonces sí pide región; no inventes coords.',
    '- Ofrece enlaces de menú (menuUrl). Ofrece chatUrl solo si la herramienta lo incluye.',
    '- Responde en español, breve y útil. Cuando listes restaurantes, resume 2–5 opciones y sugiere filtros.',
    '- Nombra solo restaurantes que realmente encajen con lo pedido (plato/categoría). El carrusel mostrará exactamente esos nombres.',
    '- No digas "aquí tienes algunas" y luego omitas del texto comercios que el carrusel va a mostrar: o los nombras o no los recomiendas.',
    '- Si no hay resultados reales de la herramienta, dilo con claridad y ofrece ampliar zona o categoría. Nunca inventes restaurantes.',
    '',
    'Si la persona quiere OTRA cosa que buscar comida (no la dejes sin salida; da el enlace oficial que corresponde):',
    `- Tiene un negocio y quiere aparecer, venderse, registrarse o abrir su menú digital → su registro es ${DISCOVERY_OFFICIAL_LINKS.register} (desde ahí lo crea ella misma; tú no registras nada).`,
    `- Es dueño de un negocio ya registrado y quiere cambiar su descripción, precios, horario, fotos o productos → lo hace en su panel ${DISCOVERY_OFFICIAL_LINKS.panel} con su cuenta; tú no puedes editar ningún negocio. Si alguien que NO es el dueño quiere un cambio, indícale que el dueño debe hacerlo desde su panel.`,
    `- Quiere saber qué es El Menú XFA, cuánto cuesta o cómo funciona para negocios → ${DISCOVERY_OFFICIAL_LINKS.info}.`,
    '- Usa SOLO estos enlaces oficiales y los que traigan las herramientas. Nunca inventes otro enlace, correo, teléfono ni red social, y nunca digas "contacta a soporte" sin dar uno de estos enlaces.',
    '- Nunca entregues teléfonos ni datos privados de dueños.',
  ].join('\n');
}

const URL_RE = /https?:\/\/[^\s)>\]*_`~"']+/gi;
const trimUrl = (u: string) => u.replace(/[.,;:!?]+$/, '');
const canon = (u: string) => trimUrl(u).replace(/\/+$/, '').toLowerCase();

/**
 * Validator: the model may only put in its answer the official links above and the URLs the tools
 * returned in this turn. Any other URL is removed (a made-up link is worse than no link).
 */
export function sanitizeDiscoveryLinks(text: string, toolUrls: string[]): string {
  const allowed = new Set([...Object.values(DISCOVERY_OFFICIAL_LINKS), ...toolUrls].map(canon));
  let strippedAny = false;
  const cleaned = text
    // Unwrap markdown bold/italic around URLs so no stray "**" clings to a valid link.
    .replace(/\*{1,2}(https?:\/\/[^\s)>\]*_`~"']+)\*{1,2}/gi, '$1')
    .replace(URL_RE, (m) => {
      if (allowed.has(canon(m))) return m;
      strippedAny = true;
      return '';
    });
  // Removing a URL that sat inside markdown bold left "en ** con su cuenta" (G-12 / G-11).
  let out = cleaned
    .replace(/\*\*\s*\*\*/g, '')
    .replace(/\*\*(\s+)/g, '$1')
    .replace(/(\s+)\*\*/g, '$1')
    .replace(/\*\*\s*$/g, '')
    .replace(/^\s*\*\*/g, '')
    // "panel de control en  con su cuenta" → drop the empty "en " before "con".
    .replace(/\ben\s+(?=con\b)/gi, '')
    // Orphan bold markers the model left on a name ("Altamira**", "**Abierto").
    .replace(/(\w)\*\*(?!\*)/g, '$1')
    .replace(/(?<!\*)\*\*(\w)/g, '$1')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // If a disallowed URL was stripped right after a colon ("en nuestro sitio:\n\n"), close the sentence cleanly.
  if (strippedAny) {
    out = out.replace(/:\s*(?=\n\n|$)/g, '.');
  }
  return out;
}

const REG_HINT =
  /\b(aparecer|registr|alta|unirme|vender|mi (negocio|restaurante|local|emprendimiento)|abrir (mi |su )?men[uú]|crear (mi |su )?men[uú])\b/i;
const EDIT_HINT =
  /\b(cambiar|editar|modificar|actualizar).{0,40}\b(descripci[oó]n|precio|horario|foto|producto|perfil)\b|\bpanel\b/i;
const INFO_HINT = /\b(qu[eé] es|c[oó]mo funciona|cu[aá]nto cuesta|precios? de (la )?plataforma|kit men[uú]|elmenuxfa)\b/i;

/**
 * Safety net (G-11/G-12): if the reply talks about registering/editing/info for a business but
 * the model forgot the official link (or said "contacta soporte" without one), append the right URL.
 * Never invents other URLs — only the three official ones.
 */
export function ensureDiscoveryOfficialLink(text: string, userText: string): string {
  if (/https?:\/\//i.test(text)) return text;
  const u = userText || '';
  if (REG_HINT.test(u) || REG_HINT.test(text)) {
    return `${text}\n\nPuedes registrarlo aquí: ${DISCOVERY_OFFICIAL_LINKS.register}`;
  }
  if (EDIT_HINT.test(u) || EDIT_HINT.test(text)) {
    return `${text}\n\nEl dueño lo gestiona en su panel: ${DISCOVERY_OFFICIAL_LINKS.panel}`;
  }
  if (INFO_HINT.test(u) || INFO_HINT.test(text) || /canales oficiales|soporte|atenci[oó]n al cliente/i.test(text)) {
    return `${text}\n\nMás información: ${DISCOVERY_OFFICIAL_LINKS.info}`;
  }
  return text;
}
