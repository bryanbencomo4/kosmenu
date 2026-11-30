/**
 * Central brain — topic classifier for the ElMenúXFA WhatsApp line.
 *
 * Taxonomy comes from the 250-message support guide (new users, consumers,
 * business prospects, registered merchants). Pure functions: no I/O.
 * Phone alone never proves ownership; `hasShops` only changes the *wording*
 * of merchant replies, not what the user is allowed to do.
 */

export type CentralTopic =
  | 'greeting'
  | 'thanks'
  | 'help'
  | 'ack'
  /** "Tengo un negocio": the submenu of everything about the service (register, how it works, prices, example, renew). */
  | 'business_menu'
  /** Renew / pay / see the due date / change or cancel the plan / a payment problem. */
  | 'renew'
  /** "Cómo consigo más clientes". */
  | 'grow'
  | 'what_is'
  | 'who_are_you'
  | 'official_number'
  | 'how_start'
  | 'coverage'
  | 'no_app'
  | 'vs_apps'
  | 'order_by_chat'
  | 'search_food'
  | 'browse_directory'
  | 'menu_of'
  | 'contact_of'
  | 'hours_of'
  | 'open_now'
  | 'delivery_find'
  | 'payments'
  | 'consumer_howto'
  | 'order_howto'
  | 'order_issue'
  | 'link_broken'
  | 'restaurant_assistant'
  | 'pricing'
  | 'register'
  | 'example_menu'
  | 'feature'
  | 'assistant_info'
  | 'support_info'
  | 'human_now'
  | 'merchant_ops'
  | 'merchant_report'
  | 'merchant_diag'
  | 'merchant_access'
  | 'merchant_account'
  | 'sensitive'
  | 'unknown';

export type MerchantDomain =
  | 'fx'
  | 'price'
  | 'product'
  | 'availability'
  | 'delivery'
  | 'links'
  | 'hours'
  | 'payments'
  | 'logo'
  | 'photo'
  | 'promo'
  | 'category'
  | 'order_status'
  | 'staff'
  | 'metrics'
  | 'settings';

export type FoodQuery = {
  category: string | null;
  query: string | null;
  label: string | null;
};

export type TopicResult = {
  topic: CentralTopic;
  domain?: MerchantDomain;
  food?: FoodQuery;
  /** Restaurant name the user mentioned (original casing). */
  restaurantName?: string | null;
  cities: string[];
  openOnly?: boolean;
  paymentHint?: string | null;
};

export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[¿¡]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The brand is El Menú Xfa. People write it as one word, split, or just "xfa".
 * Folded text only (accents already removed).
 */
export function foldBrandMentions(folded: string): string {
  return folded
    .replace(/\b(?:el\s+)?menu\s*x\s*f\s*a\b/g, 'elmenuxfa')
    .replace(/\b(?:el\s+)?menu\s*xfa\b/g, 'elmenuxfa')
    .replace(/\b(?:el\s+)?menuxfa\b/g, 'elmenuxfa')
    .replace(/\b(?:el\s+)?elmenu\s*xfa\b/g, 'elmenuxfa')
    .replace(/\bmenu\s+de\s+xfa\b/g, 'elmenuxfa')
    .replace(/\b(?:el\s+)?xfa\b/g, 'elmenuxfa')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Light spelling fixes that otherwise hide a signup ("kiero", "negosio", "menuxfa"). */
export function foldColloquial(folded: string): string {
  return foldBrandMentions(folded)
    .replace(/\b(kiero|qiero)\b/g, 'quiero')
    .replace(/\b(negosio|negozio)\b/g, 'negocio')
    .replace(/\bafliar/g, 'afiliar')
    .replace(/\bunirrme\b/g, 'unirme')
    .replace(/\bregistrame\b/g, 'registrarme');
}

/**
 * Someone who wants their own business on the platform, not a diner looking for a menu.
 * `register` is clear. `ask` is only the brand or a vague interest, so we ask which they mean.
 */
export function prospectSignal(text: string): 'register' | 'ask' | null {
  const x = foldColloquial(fold(text));
  if (/\b(recomiend\w*|les recomiendo|te recomiendo)\b/.test(x) && !/\b(mi|registrar|unirme|afiliar|formar parte)\b/.test(x)) {
    return null;
  }
  const joining =
    /\b(formar parte|ser parte)\b/.test(x) ||
    /\b(unirme|afiliarme|afiliar|registrarme|registrar mi|darme de alta)\b/.test(x) ||
    /\b(trabajar|colaborar) con (ustedes|elmenuxfa)\b/.test(x) ||
    /\bme (gustaria|interesa) (trabajar|ser parte|formar parte|unirme|afiliarme)\b/.test(x) ||
    /\b(meter mi (local|negocio|restaurante|comercio)|incluir mi (local|negocio|restaurante|comercio|menu)|publicar mis productos|poner mi (local|negocio|restaurante|comercio))\b/.test(x) ||
    /\baparezc\w*.{0,24}(ahi|alla|elmenuxfa|plataforma|aplicacion|menu)\b/.test(x) ||
    /\bsalir en (elmenuxfa|la plataforma|su plataforma)\b/.test(x) ||
    (/\b(salgo|aparezco) en\b/.test(x) && /\b(elmenuxfa|plataforma)\b/.test(x)) ||
    /\bquiero que mis productos\b/.test(x) ||
    /\btengo un negocio y me interesa\b/.test(x) ||
    /\b(mi restaurante|mi local|mi negocio|mis productos).{0,40}(elmenuxfa|plataforma|aplicacion)\b/.test(x) ||
    /\b(elmenuxfa|plataforma).{0,40}(unirme|afiliar|registrar|mi negocio|mi restaurante|mi local)\b/.test(x) ||
    /\bcomo (hago|puedo) para unirme\b/.test(x) ||
    /\bque tengo que hacer para (salir|unirme|registrar|aparecer)\b/.test(x);
  if (joining && !/\b(quiero (comer|pedir|una pizza|hamburgues))\b/.test(x)) return 'register';
  if (/\b(pizza|hamburgues|sushi|arepa|empanad|comer|antojo)\b/.test(x)) return null;
  if (/^(hola\s+)?elmenuxfa[.!? ]*$/.test(x)) return 'ask';
  if (/\b(me interesa|quiero saber)\b/.test(x) && /\belmenuxfa\b/.test(x) && !/\b(precio|plan|cuesta|registrar)\b/.test(x)) return 'ask';
  return null;
}

const CITY_LIST: Array<{ re: RegExp; label: string }> = [
  { re: /\bsan cristobal\b/, label: 'San Cristóbal' },
  { re: /\btachira\b/, label: 'Táchira' },
  { re: /\btariba\b/, label: 'Táriba' },
  { re: /\bpalmira\b/, label: 'Palmira' },
  { re: /\bcaracas\b/, label: 'Caracas' },
  { re: /\bmaracaibo\b/, label: 'Maracaibo' },
  { re: /\bvalencia\b/, label: 'Valencia' },
  { re: /\bbarquisimeto\b/, label: 'Barquisimeto' },
  { re: /\bmerida\b/, label: 'Mérida' },
  { re: /\bcucuta\b/, label: 'Cúcuta' },
];

export function extractCities(t: string): string[] {
  const out: string[] = [];
  for (const c of CITY_LIST) if (c.re.test(t)) out.push(c.label);
  return out;
}

const NAME_STOP = new Set(
  [
    'hola', 'buenas', 'buenos', 'quiero', 'necesito', 'me', 'mi', 'puedo', 'como', 'cual', 'donde', 'que',
    'tengo', 'tienen', 'hay', 'busco', 'ya', 'el', 'la', 'los', 'las', 'un', 'una', 'por', 'para', 'si',
    'elmenuxfa', 'elmenúxfa', 'whatsapp', 'instagram', 'zelle', 'excel', 'qr', 'venezuela', 'gracias',
    'favor', 'porfa', 'esto', 'ese', 'esa', 'este', 'esta', 'cuanto', 'cuánto', 'cuando', 'cuándo',
    'tambien', 'también', 'pero', 'ayuda', 'ustedes', 'aqui', 'aquí', 'ok', 'dale', 'vale', 'sí', 'no',
    'es', 'se', 'son', 'hacen', 'tiene', 'puede', 'pueden', 'dime', 'dame', 'pasame', 'pásame', 'envia',
    'envía', 'mandame', 'mándame', 'cual', 'cuál', 'quien', 'quién', 'sabes', 'saben', 'estoy', 'soy',
    'estan', 'están', 'está', 'esta', 'tienes', 'hacer', 'registrar', 'ver', 'pedir', 'comprar',
    'dos', 'tres', 'estaba', 'fue', 'les', 'lo', 'le', 'al', 'del', 'de', 'en', 'con', 'sin', 'y', 'o', 'a',
    'zelle', 'pago', 'dólares', 'dolares', 'bolívares', 'bolivares', 'usd', 'bcv',
  ].map((s) => s.toLowerCase()),
);

/** Best-effort: capitalised phrase that looks like a business name. */
export function extractRestaurantName(original: string): string | null {
  const text = original.replace(/[¿?¡!.,;:()"“”]/g, ' ').replace(/\s+/g, ' ').trim();
  const tokens = text.split(' ');
  const candidates: string[] = [];
  let cur: string[] = [];
  const cityTokens = new Set(
    CITY_LIST.flatMap((c) => c.label.toLowerCase().split(' ')).concat(['san', 'cristobal', 'cristóbal']),
  );
  const flush = () => {
    while (cur.length && /^(de|del|la|el|los|las|y)$/i.test(cur[cur.length - 1])) cur.pop();
    if (cur.length) candidates.push(cur.join(' '));
    cur = [];
  };
  tokens.forEach((tok, i) => {
    const isCap = /^[A-ZÁÉÍÓÚÑ][\p{L}\d'’]+$/u.test(tok);
    const lower = fold(tok);
    const sentenceStart = i === 0;
    if (isCap && !NAME_STOP.has(lower) && !cityTokens.has(lower) && !(sentenceStart && NAME_STOP.has(lower))) {
      cur.push(tok);
    } else if (cur.length && /^(de|del|la|el|los|las|y)$/i.test(tok)) {
      cur.push(tok);
    } else {
      flush();
    }
  });
  flush();
  const best = candidates.sort((a, b) => b.length - a.length)[0];
  if (!best || best.length < 3) return null;
  return best;
}

const LOWER_NAME_LEAD =
  /\b(?:menu|carta|catalogo|restaurante|local|negocio|horario|telefono|numero|whatsapp|contacto|direccion|delivery|pedir en|pedir a|abre|abren|cierra|cierran)\s+(?:de|del)\s+(.+)$/;
const LOWER_NAME_CUT =
  /\s+(?:en|por favor|porfa|pls|plis|hoy|ahora|para|que|y|cuanto|con|a domicilio|cerca)\b.*$/;
const LOWER_NAME_NOT =
  /^(?:mi|mis|tu|tus|su|sus|nuestr\w*|ese|esa|este|esta|eso|esto|ellos|ustedes|hoy|manana|la semana|dia|el dia|comida|restaurante|negocio|local|alguno|algun|otro|otra|un|una)\b/;

/**
 * WhatsApp users type names in lowercase ("el menú de toro bravo"). Read the name after
 * "menú de / carta de / horario de …" when no capitalised name was found. Never a food
 * ("el menú de pizzas") nor a pronoun / own business ("el menú de mi negocio").
 */
export function extractLowercaseRestaurantName(original: string, food: FoodQuery | null | undefined): string | null {
  const t = fold(original).replace(/[^a-z0-9ñ\s'&-]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = LOWER_NAME_LEAD.exec(t);
  if (!m) return null;
  const raw = m[1]!.replace(/^(?:la|el|los|las)\s+/, '').replace(LOWER_NAME_CUT, '').trim();
  const words = raw.split(' ');
  if (raw.length < 3 || words.length > 5 || LOWER_NAME_NOT.test(raw)) return null;
  if (extractCities(raw).length) return null;
  // "el menú de pizzas" names a food; "el menú de pizzas el trueno" names a restaurant.
  if ((food || parseFood(raw)) && words.length <= 2) return null;
  return raw;
}

const DISH_TRIGGER =
  /\b(?:donde (?:venden|vende|vendan|hay|consigo|compro|encuentro|puedo (?:comprar|conseguir|encontrar|comer|pedir)|conseguir|comprar|encontrar)|(?:venden|vende|tienen|tiene|preparan|hacen)|(?:hay)|se me antoja|me antoja|antojo de|tengo antojo de|me provoca|busco|quiero|quisiera|queria|necesito|dame|pasame)\s+/;
const DISH_FILLER = /^(?:(?:un|una|unos|unas|el|la|los|las|algo de|algo|de|por|unos? cuantos?|alguien que venda)\s+)+/;
const DISH_CUT =
  /\s+(?:en|cerca|por aqui|por mi|por mi zona|hoy|ahora|para|donde|que|cuanto|cuantos|a domicilio|abiert[oa]s?|con delivery|por favor|pls|porfa|ya|esta noche|manana)\b.*$/;
const DISH_NOT_FOOD =
  /^(?:ayuda|informacion|info|saber|ver|hablar|pedir|registr\w*|cambi\w*|conocer|empezar|comenzar|mi |mis |nuestr\w*|un asesor|asesor|humano|persona|menu|carta|enlace|link|precio|precios|cotizacion|plan|planes|cuenta|probar|crear|usar|tener|poner|hacer|que |como |cuanto|restaurante|restaurantes|comida|comer|cenar|almorzar|desayunar|lugar|sitio|negocio|local|algo|cosa|delivery|domicilio|envio|pedido|orden|ordenar|reservar|reserva|mesa|hablar|ayudarme|contactar|el menu|la carta|esto|eso|ese|esa|este|esta|asistente|bot|soporte|queja|reclamo|abierto|cerca|opciones|recomendacion|recomendaciones)\b/;

/**
 * "donde venden tequeños", "se me antoja un pastel de chucho", "busco cachapas":
 * the dish the person wants, for foods not in the fixed rule list. `original` keeps the ñ
 * so product names like "Tequeños" can be matched in the database.
 */
export function extractDishQuery(original: string): string | null {
  const t = fold(original);
  const lowered = original.toLowerCase();
  const m = DISH_TRIGGER.exec(t);
  if (!m) return null;
  let start = m.index + m[0].length;
  let tail = t.slice(start);
  const filler = DISH_FILLER.exec(tail);
  if (filler) {
    start += filler[0].length;
    tail = t.slice(start);
  }
  tail = tail.replace(/[¿?¡!.,;:]/g, ' ').replace(/\s+/g, ' ').trim();
  const cut = tail.replace(DISH_CUT, '').trim();
  if (!cut || cut.length < 3 || DISH_NOT_FOOD.test(cut)) return null;
  const words = cut.split(' ').filter(Boolean).slice(0, 4);
  if (!words.length) return null;
  const dish = words.join(' ');
  // Re-read the same words from the original text so "ñ" survives.
  const origTokens = lowered.replace(/[¿?¡!.,;:]/g, ' ').split(/\s+/).filter(Boolean);
  const foldedTokens = origTokens.map((w) => fold(w));
  for (let i = 0; i + words.length <= origTokens.length; i += 1) {
    if (words.every((w, k) => foldedTokens[i + k] === w)) return origTokens.slice(i, i + words.length).join(' ');
  }
  return dish;
}

export function parseFood(t: string): FoodQuery | null {
  const rules: Array<[RegExp, FoodQuery]> = [
    [/\bpizza|pizzeria/, { category: 'pizzas', query: 'pizza', label: 'pizza' }],
    [/\bhamburgues|burger/, { category: 'hamburguesas', query: 'hamburguesa', label: 'hamburguesas' }],
    [/\bsushi/, { category: 'sushi', query: 'sushi', label: 'sushi' }],
    [/\barepa/, { category: 'arepas', query: 'arepa', label: 'arepas' }],
    [/\bpollo|broaster/, { category: 'pollo', query: 'pollo', label: 'pollo' }],
    [/\bperros? calientes?|hot ?dog/, { category: null, query: 'perro caliente', label: 'perros calientes' }],
    [/\bempanada/, { category: null, query: 'empanada', label: 'empanadas' }],
    [/\bpostre|torta|pastel(?! de (chucho|pollo|carne|morrocoy|jamon|queso|cazon|pescado))|dulce/, { category: 'postres', query: null, label: 'postres' }],
    [/\bdesayun/, { category: null, query: 'desayuno', label: 'desayunos' }],
    [/\bcomida china|china\b/, { category: null, query: 'china', label: 'comida china' }],
    [/\bcomida venezolana|criolla/, { category: 'criolla', query: null, label: 'comida criolla' }],
    [/\btaco|mexican/, { category: 'tacos', query: 'mexicana', label: 'comida mexicana' }],
    [/\bparrilla|carne|asado/, { category: 'parrilla', query: null, label: 'parrilla' }],
    [/\bvegetarian|vegano|saludable/, { category: 'saludable', query: null, label: 'opciones saludables' }],
    [/\bbebida|snack|refresco|jugo/, { category: null, query: 'bebidas', label: 'bebidas y snacks' }],
    [/\bcafe\b|cafeteria/, { category: 'cafe', query: null, label: 'café' }],
    [/\bpor kilo/, { category: null, query: 'kilo', label: 'comida por kilo' }],
  ];
  // Drop food that only appears inside abandonment ("olvidate de la pizza") so the dish they
  // return to ("volvamos a las hamburguesas") wins — G-03 continuity after a pizza detour.
  const cleaned = t
    .replace(
      /\b(?:olvid\w*|descart\w*|nada de|excepto|ya no(?:\s+quiero)?|no quiero)\s+(?:de\s+)?(?:la\s+|el\s+|las\s+|los\s+|esa\s+|ese\s+|eso\s+)?[a-zñ]{3,30}\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ');
  // Prefer the LAST positive food mention when several remain ("ahora hamburguesas").
  let last: FoodQuery | null = null;
  let lastIdx = -1;
  for (const [re, food] of rules) {
    const m = re.exec(cleaned);
    if (m && m.index >= lastIdx) {
      last = food;
      lastIdx = m.index;
    }
  }
  return last;
}

const CAPABILITY_Q =
  /^(hola[, ]+)?(puedo|se puede|podria|podrian|es posible|el sistema|el menu (permite|tiene|puede)|el cliente puede|ese asistente|el asistente puede|tienen|tiene|hay|permite|incluye|funciona|cuanto|que incluye|como funciona|existe|venden|trabajan|ofrecen)\b/;

export function merchantDomain(t: string, opts: { mine: boolean }): MerchantDomain | null {
  if (
    /\b(tasa|tasas|taza|bcv|tipo de cambio)\b/.test(t) &&
    !/\b(usa|utiliza|maneja) (el|la) (restaurante|negocio|local)/.test(t)
  ) {
    return 'fx';
  }
  if (
    /\b(enlace|link|qr|codigo qr)\b/.test(t) &&
    (opts.mine || /\b(mi|mis|debo|imprimir|compartir mi|recibir pedidos)\b/.test(t))
  ) {
    return 'links';
  }
  if (/\b(enviarle|mandarle|enviar|mandar) (mi|el) menu\b/.test(t) && /\bcliente\b/.test(t)) return 'links';
  if (/\b(agotad\w*|reactiv\w+|volver a activar|activar (nuevamente )?(los )?(pedidos|producto)|desactivar (el )?producto)\b/.test(t)) {
    return 'availability';
  }
  if (/\b(cierro|cerrar|abrir) (temporalmente|mi negocio)|horario de atencion de mi|cambiar el horario|cambiar mi horario\b/.test(t)) {
    return 'hours';
  }
  // The owner asking about their OWN hours ("qué horario tengo", "mi horario"), not a restaurant's.
  if (opts.mine && /\b(mi|mis) horarios?\b|\bhorarios? (que )?(tengo|tenemos)\b|\bhorarios? de mi (negocio|local|restaurante)\b/.test(t)) {
    return 'hours';
  }
  if (/\bprecio\b/.test(t) && /\b(cambi|actualiz|modific|pon|subir|bajar|editar)\w*/.test(t)) return 'price';
  if (/\b(tarifa de delivery|zona de reparto|zonas de reparto|zonas? de delivery|configurar (el )?delivery)\b/.test(t)) {
    return 'delivery';
  }
  if (/\bmetodos? de pago\b/.test(t) && /\b(agreg|configur|cambi|quiero|como)\w*/.test(t)) return 'payments';
  if (
    !/\blogo\b/.test(t) &&
    /\b(foto|fotos|imagen|imagenes)\b/.test(t) &&
    /\b(cambi|actualiz|pon|poner|sub|mejor|nueva|nuevo|quiero|necesito|como)\w*/.test(t) &&
    !CAPABILITY_Q.test(t)
  ) {
    return 'photo';
  }
  if (/\b(logo|descripcion de mi)\b/.test(t) && /\b(cambi|actualiz|quiero|como|necesito)\w*/.test(t)) {
    return 'logo';
  }
  if (/\bpromocion\b/.test(t) && /\b(crear|creo|crearla|armar|quiero (hacer|armar|crear))\b/.test(t)) return 'promo';
  if (/\bcategoria\b/.test(t) && /\b(crear|nueva|agregar|agrego|necesito|como)\b/.test(t)) return 'category';
  if (/\b(estado de un pedido|estado del pedido)\b/.test(t) && /\b(cambiar|cambio|necesito|quiero)\b/.test(t)) {
    return 'order_status';
  }
  if (/\b(empleado|empleados|colaborador|mesero|cocinero)\b/.test(t) && /\b(agregar|agrego|anadir|quiero|necesito|como)\b/.test(t)) {
    return 'staff';
  }
  if (
    /\b(producto nuevo|nuevo producto|agregar (un |una )?producto|agrego (un |una )?producto|tamanos|extras|adicionales|ingredientes)\b/.test(t) &&
    /\b(agreg|anad|crear|necesito|quiero|como|cargar)\w*/.test(t) &&
    !CAPABILITY_Q.test(t)
  ) {
    return 'product';
  }
  if (/\b(cambiar|cambio|actualizar|modificar|editar)\b/.test(t) && /\b(correo|descripcion|nombre) (de mi|del)\b/.test(t)) {
    return 'settings';
  }
  if (/\bcorreo de mi cuenta\b/.test(t)) return 'settings';
  return null;
}

const SENSITIVE =
  /\b(contrasena|clave|password|token|codigo de verificacion|otp)\b.*\b(de|del|ajena|otro|otra|dueno|dueña)\b|\b(telefono|numero) (personal|privado) (del|de la) (dueno|dueña)|datos (privados|personales) de (otro|otra|un|una)|ventas de (otro|otra|la competencia)/;

/**
 * A message made ONLY of greeting words ("hola buenas noches", "hey que tal", "holaaa buenas tardes
 * amigo") is a greeting. It is a closed vocabulary of courtesy words with at least one real greeting
 * word in it: nothing about food, a restaurant or the business can hide in there.
 */
const GREETING_CORE = /^(h?ola+|buenas+|buenos|buen|hey+|hi|hello|saludos|epa|ey|wenas|buenisimas)$/;
const GREETING_FILLER = /^(dias?|tardes|noches|que|tal|como|estas?|estan|andas|todo|bien|amigo|amiga|amigos|hermano|bro|mi|gente|a|todos|todas|y|vale)$/;
export function isOnlyGreeting(folded: string): boolean {
  const tokens = folded.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 6) return false;
  return tokens.some((w) => GREETING_CORE.test(w)) && tokens.every((w) => GREETING_CORE.test(w) || GREETING_FILLER.test(w));
}

/** "ayuda", "me ayudas", "qué puedes hacer", "info": the person asks what this chat does, nothing more. */
const HELP_ASK =
  /^(?:(?:por favor|porfa|xfa|pls)\s+)?(?:ayuda|ayudame|ayudenme|ayudanos|auxilio|help|info|informacion|opciones|necesito ayuda|quiero ayuda|(?:me )?(?:ayudas|ayudan|puedes ayudarme|pueden ayudarme|puedes ayudar|pueden ayudar)|me puedes ayudar|me pueden ayudar|en que (?:me )?(?:ayudas|ayudan|puedes ayudarme|puedes ayudar|pueden ayudarme)|que (?:haces|hacen|puedes hacer|pueden hacer|sabes hacer|ofreces|ofrecen)|para que sirves|como (?:me )?(?:ayudas|puedes ayudarme)|alguien|hay alguien|hay alguien ahi|alguien ahi)(?:\s+(?:por favor|porfa|xfa))?$/;
/** A bare acknowledgement, answer or reaction with nothing to answer: "ok", "dale", "si", "no", "jajaja", "👍". */
const ACK_ONLY =
  /^(?:ok+|okey|okay|oki|vale|dale|listo|lista|si+|sip|claro|no+|nop|nada|aja|ya|bueno|bien|perfecto|genial|excelente|super|entiendo|entendido|de acuerdo|(?:ja|je|ji|jo)+|jaj\w*|jej\w*|lol|xd+|haha+|ah|ahh|uh|mmm+|hmm+|ajam)$/;
/** Renew, pay, due date, a payment that does not show, "mi plan": everything about the person's own plan. */
const RENEW_RE =
  /\b(renov\w*|reactiv\w*|se me (?:vencio|acabo)|(?:esta|estan|ya) venc\w+|vencio (?:mi|el|la)|venc(?:e|imiento)\b.{0,16}\b(?:plan|membresia|suscripcion|mensualidad|servicio)|pagar (?:mi |la |el |una |otra )?(?:plan|mensualidad|membresia|suscripcion|mes\b)|pago de (?:mi |la |el )?(?:plan|mensualidad|membresia|suscripcion)|fecha de (?:corte|pago|vencimiento)|cuando (?:vence|me toca pagar|toca pagar)|vence mi|mi (?:plan|membresia|suscripcion|mensualidad)|ya pague|hice (?:el|mi) (?:pago|transferencia)|mi pago no|pague y)\b/;
/** "Renovar mi menú" (restyle it) is not "renovar mi plan"; an order or a food search is never a renewal. */
export function isRenewAsk(folded: string): boolean {
  if (!RENEW_RE.test(folded)) return false;
  if (/\b(pedido|delivery|comida|restaurantes? cerca)\b/.test(folded)) return false;
  const restyle = /\brenov\w*\b/.test(folded) && /\b(menu|carta|productos?|fotos?|logo|local|imagen|decoracion)\b/.test(folded);
  return !(restyle && !/\b(plan|membresia|suscripcion|mensualidad|servicio)\b/.test(folded));
}
/** "Cómo consigo más clientes": growth, not a food search and not a signup. */
const GROW_RE =
  /\b(?:conseguir|atraer|captar|aumentar|tener|buscar|ganar) (?:mas |nuevos |mis )?clientes\b|\bvender mas\b|\bmas (?:ventas|clientes)\b|\bdarme a conocer\b|\bque me conozcan\b|\bpublicidad\b/;
const GROW_PROSPECT_RE = /\bpromocionar(?:me| mi)?\b|\bpromocion de mi (?:negocio|restaurante|local)\b/;
/** "Tengo un negocio" / "información del servicio": the person is a prospect who has not said what they want yet. */
const BUSINESS_MENU_RE =
  /^(?:(?:tengo|soy|manejo|administro|tengo mi|soy dueno de|soy duena de)(?: un| una| mi)? ?(?:negocio|restaurante|local|comercio|tienda|pizzeria|panaderia|cafeteria|emprendimiento)(?: propio| propia)?|(?:para )?(?:negocios|restaurantes|comercios|emprendedores)|servicio para (?:negocios|restaurantes|comercios))$|\b(?:informacion|info|detalles|saber mas|conocer|quiero conocer)\b.{0,24}\b(?:servicio|plataforma|para (?:mi )?negocio|para (?:mi )?restaurante)\b|\b(?:servicio|plataforma) para (?:negocios|restaurantes|comercios)\b/;
const EMOJI_ONLY = /^[\p{Extended_Pictographic}\p{Emoji_Component}\s]+$/u;
const GREETING_LEAD = /^(?:h?ola+|buenas+|buenos|buen|hey+|hi|hello|saludos|epa|ey|wenas|dias?|tardes|noches|amigo|amiga|hermano|bro|gente)$/;

/** Strips the greeting words in front ("hola buenas noches, me ayudas?" → "me ayudas"). */
function afterGreeting(folded: string): string {
  const tokens = folded.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && GREETING_LEAD.test(tokens[i]!)) i += 1;
  return tokens.slice(i).join(' ');
}

export function classifyCentralTopic(params: {
  text: string;
  hasShops: boolean;
  hasPendingName?: boolean;
}): TopicResult {
  const original = params.text || '';
  const t = foldColloquial(fold(original));
  const hasShops = params.hasShops;
  const cities = extractCities(t);
  const food = parseFood(t) || undefined;
  const restaurantName = extractRestaurantName(original) ?? extractLowercaseRestaurantName(original, food);
  const base = { cities, food, restaurantName } as const;
  const res = (topic: CentralTopic, extra: Partial<TopicResult> = {}): TopicResult => ({
    topic,
    ...base,
    ...extra,
  });

  if (!t || /^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|hi|hello|saludos|buen dia|epa|que tal)([!?. ]*)$/.test(t) || isOnlyGreeting(t)) {
    return res('greeting');
  }
  if (/^(gracias|muchas gracias|mil gracias|ok gracias|listo gracias|perfecto gracias|chao|adios|hasta luego)( por (todo|tu ayuda|la ayuda|esto|eso|lo de hoy))?([!?. ]*)$/.test(t)) {
    return res('thanks');
  }
  {
    const bare = t.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (HELP_ASK.test(afterGreeting(t)) || /^[?¿!¡.\s]+$/.test(original)) return res('help');
    if (ACK_ONLY.test(bare) || (original.trim() && EMOJI_ONLY.test(original.trim()))) return res('ack');
  }

  if (SENSITIVE.test(t)) return res('sensitive');

  // --- Human / support ---
  if (
    /\b(como|donde|cual)\b.*\b(puedo )?(hablar|comunicar\w*|contactar)\b.*\b(alguien|persona|atencion|soporte|asesor)\b/.test(t) ||
    /\b(necesito|quiero) (hablar con |contactar )?(el )?soporte\b/.test(t) ||
    /\bhablar con soporte\b/.test(t) ||
    /\bsoporte de la plataforma\b/.test(t) ||
    /\batencion (personalizada|al cliente)\b/.test(t) ||
    /\btienen (soporte|atencion)\b/.test(t)
  ) {
    return res('support_info');
  }
  if (
    /\b(hablar|comunicarme|comunicarnos) con (un |una )?(asesor|asesora|humano|agente|persona( real)?|persona de (soporte|atencion)|alguien( primero)?)\b/.test(t) ||
    /\b(quiero|necesito|prefiero|pasame con|pasenme con) (un |una |hablar con )?(humano|asesor|asesora|persona real|agente)\b/.test(t) ||
    /\bpas(a|e|ar|en|an)(me|nos)? con (un |una )?(humano|asesor|asesora|persona|agente|alguien)\b/.test(t) ||
    /\b(asesor|alguien) que conozca\b/.test(t) ||
    /\bme pueden contactar\b|\bque me (contacten|llamen)\b|\bllamenme\b|\bdemostracion\b/.test(t) ||
    /\bnecesito hablar con alguien\b/.test(t) ||
    /\bmejor (un |una )?(humano|asesor|persona)\b/.test(t) ||
    t === 'humano' ||
    t === 'asesor'
  ) {
    return res('human_now');
  }

  // --- The service itself: renew / pay the plan, win clients, "I have a business" ---
  // The model reads the meaning; these are the cheap fast path for the clear cases (code validates later:
  // a plan is only shown with a verified session, never from the phone number alone).
  if (isRenewAsk(t)) return res('renew');
  if (GROW_RE.test(t) || (!hasShops && GROW_PROSPECT_RE.test(t))) return res('grow');
  if (!hasShops && BUSINESS_MENU_RE.test(t)) return res('business_menu');

  // --- Restaurant-specific assistant / contact ---
  if (
    /\b(hablar|conectar\w*|comunicar\w*|pasame|enlace|link|escribir)\b.{0,40}\basistente\b.{0,24}\b(de|del)\b/.test(t) ||
    /\basistente (de|del) (restaurante|local|negocio|[a-z]+)/.test(t) && /\b(hablar|conectar|conecten|pasame|quiero)\b/.test(t)
  ) {
    return res('restaurant_assistant');
  }

  // Post-order trouble (consumer side).
  if (
    /\b(hice|realice|acabo de (hacer|realizar)|mi) (un )?pedido\b.*\b(cuanto tarda|tarda|estado|llego|diferente|equivoque|cancelar|demora)\b/.test(t) ||
    /\b(estado de mi pedido|cancelar (un|el|mi) pedido|me equivoque al hacer el pedido|me llego un pedido|recibieron mi pedido|recibieron mi orden|cuanto tarda mi pedido|pedido (que )?(acabo|equivocado))\b/.test(t) ||
    /\bdonde puedo consultar el estado\b/.test(t) ||
    /\b(reportar un problema con mi comida|problema con mi comida|mi comida llego)\b/.test(t) ||
    /\b(restaurante no me responde|no me responden)\b/.test(t)
  ) {
    return res('order_issue');
  }

  // --- Registered / merchant operations ---
  const domain = merchantDomain(t, { mine: hasShops });
  const isCapability = CAPABILITY_Q.test(t) && !/\b(como (cambio|agrego|creo|marco|cierro|configuro|anado|actualizo))\b/.test(t);

  if (/\b(no puedo entrar|no puedo ingresar|recuperar? (el )?acceso|olvide (mi )?(clave|contrasena)|restablecer|como entro|acceso a mi cuenta|iniciar sesion)\b/.test(t) && !/asistente/.test(t)) {
    return res('merchant_access');
  }
  if (/\b(como entro al asistente|entrar al asistente de mi negocio|asistente de mi negocio)\b/.test(t)) {
    return res('merchant_access', { domain: 'settings' });
  }
  if (
    (/\b(tengo otro local|otro local|segundo local|dos restaurantes|mis (dos )?(restaurantes|negocios|locales)|administrar los dos|agregarlo a mi cuenta|cambiar de negocio|cambiar entre)\b/.test(t) &&
      !(CAPABILITY_Q.test(t) && !hasShops)) ||
    /\b(cuando vence|vence mi|mi suscripcion|plan tengo|plan contratado|mi membresia|mi plan)\b/.test(t) ||
    /\bcambiar el correo\b|\bcorreo de mi cuenta\b/.test(t) ||
    /\bproblema con mi cuenta\b|\brevisen mi cuenta\b/.test(t)
  ) {
    return res('merchant_account');
  }
  if (
    /\b(cuantos pedidos (recibi|tuve|llegaron)|cuanto vendi|cuanto he vendido|pedidos pendientes|pedidos de hoy|ultimo pedido|quien realizo|ventas por producto|producto mas vendido|mas vendido|ventas de (hoy|ayer)|cuanto (he )?vendido)\b/.test(t) &&
    !/\b(mis? clientes|se puede)\b/.test(t) &&
    !(CAPABILITY_Q.test(t) && !hasShops)
  ) {
    return res('merchant_report');
  }
  if (
    /\b(menu esta funcionando|revisar si mi menu|pendiente por configurar|revisar mi restaurante|negocio (esta )?visible|visible para (los )?clientes|no aparecen mis productos|no me aparecen mis productos|asistente no (esta )?respondiendo|no esta respondiendo correctamente|cliente (dice )?que no puede|no puede hacer pedidos|no me estan llegando|no me llegan (las )?notificaciones|ya les explique|tienen esa informacion|quiero resolverlo por aqui|hacer todos estos cambios desde el chat|sin entrar al panel)\b/.test(t) ||
    /\bya tengo mi (restaurante|negocio) registrado\b/.test(t) ||
    /\bpor que no aparecen\b.*\bmenu\b/.test(t)
  ) {
    return res('merchant_diag');
  }
  if (/\b(sin entrar al panel|desde el chat|resolverlo por aqui|resolver(lo)? por aqui)\b/.test(t)) {
    return res('merchant_ops', { domain: 'settings' });
  }
  if (domain && (hasShops || !isCapability)) {
    return res('merchant_ops', { domain });
  }

  // Consumer wording that collides with merchant / prospect vocabulary.
  if (/\bpedido sin registrarme\b|\bsin registrarme\b.*\bpedido\b/.test(t)) return res('consumer_howto');
  if (
    /\b(registrarme como cliente|registrarme para ver|sin tener cuenta|si no tengo cuenta|sin cuenta)\b/.test(t) ||
    /\bnecesito registrarme para ver\b/.test(t)
  ) {
    return res('no_app');
  }
  if (
    /\b(que usa el restaurante|tasa que usa)\b/.test(t) ||
    /\bprecios? en (bolivares|bs|dolares)\b/.test(t) ||
    /\bver los precios antes\b|\bantes de hacer el pedido\b/.test(t) ||
    /\b(compartir|enviar|mandar)\b.*\b(enlace|link|menu)\b.*\b(familia|amigo|otra persona|persona)\b/.test(t) ||
    /\bcompartir un menu con otra persona\b/.test(t) ||
    /\b(es el mismo|el menu que me enviaron)\b/.test(t) ||
    /\b(tamano de|ingredientes? adicionales?|agregar ingredientes|extras?|sin cebolla|no quiero cebolla|dos por uno|factura|varias direcciones|para manana|pedir para retirar|retirar (el|mi) pedido|pagar en efectivo|pedir varias cosas|permiten retirar)\b/.test(t)
  ) {
    return res('consumer_howto');
  }
  if (/\b(esta|estan|sea|sean) afiliad\w+/.test(t)) return res('menu_of');
  if (/\bque hago ahora\b|\bya encontre el restaurante\b/.test(t)) return res('order_howto');
  if (/\bpromociones? (hoy|de hoy)\b/.test(t)) return res('browse_directory');
  if (/\bcomo (hago|puedo|pido)\b.{0,24}\bpedir\b/.test(t) || /\bpedir (directamente )?(por|desde) el menu\b/.test(t)) {
    return res('order_howto');
  }
  if (/\bmis clientes\b.*\b(pidan|pedir|pedidos)\b/.test(t)) return res('feature');
  if (/\b(conseguir|tener|obtener|crear) (un )?menu digital\b/.test(t) && !restaurantName) return res('how_start');
  if (/\bsolamente con restaurantes|solo (con )?restaurantes|tiendas que venden|no comida\b/.test(t)) return res('feature');
  if (/\bayudan a configurar\b|\bconfigurar el menu\b|\bconfigure el menu\b/.test(t)) return res('feature');
  if (/\bcambiar los precios\b/.test(t)) return res('feature');

  // A clear signup must win over "qué hacen" ("tengo un negocio y me interesa lo que hacen").
  // Price and plan questions stay on the published pricing answer ("¿cuánto cuesta afiliar?").
  if (
    !hasShops &&
    prospectSignal(original) === 'register' &&
    !/\b(cuanto cuesta|cuanto vale|precio|precios|planes|plan anual|plan mensual|mensualidad|suscripcion|membresia)\b/.test(t)
  ) {
    return res('register');
  }

  // --- Platform info (new users) ---
  if (/\b(que es elmenuxfa|que hace(n)? (ustedes|elmenuxfa)|que hacen|explic\w+ que hacen|quienes son|a que se dedican|ustedes son un restaurante|que servicio ofrecen|como funciona (su|la|esta) plataforma|primera vez|no conozco la plataforma|como funciona esto|lo de los asistentes)\b/.test(t) && !/\bcomo funciona lo de los asistentes\b/.test(t)) {
    return res('what_is');
  }
  if (/\bcomo funciona lo de los asistentes\b/.test(t)) return res('assistant_info');
  if (/\b(con quien tengo el gusto|con quien hablo|eres (un )?(bot|robot|ia|persona)|quien eres|quien me escribe)\b/.test(t)) {
    return res('who_are_you');
  }
  if (/\b(numero (es )?(el )?oficial|este numero es|numero correcto|numero equivocado)\b/.test(t)) {
    return res('official_number');
  }
  if (/\b(descargar|aplicacion|app\b)/.test(t) && /\b(tienen|hay|descargar|necesito|que hay que|pedir comida)\b/.test(t) && !/\bmi (negocio|restaurante)\b/.test(t)) {
    if (/\bdiferencia|delivery\b/.test(t)) return res('vs_apps');
    return res('no_app');
  }
  if (/\bsin descargar\b|\bdesde (el )?navegador\b/.test(t)) return res('no_app');
  if (/\bdiferencia\b.*\b(aplicacion|app|delivery)\b/.test(t)) return res('vs_apps');
  if (/\b(pedir comida|hacer (un )?pedido|pedir)\b.*\b(este numero|por aqui|por whatsapp)\b/.test(t) || /\besto funciona por whatsapp\b/.test(t)) {
    return res('order_by_chat');
  }

  // --- Business prospect ---
  // Kit Portamenú: always commercial pricing/redirect path (never food search).
  if (/\b(kit portamen|portamen[uú]|kit menu inteligente|kit men[uú] inteligente)\b/.test(t)) {
    return res('pricing');
  }
  // Guided nav for prospectos (landing, panel, legal, APK) — never invents URLs.
  // `t` is already folded (no accents): sesion, terminos, etc.
  if (
    /\b(landing|pagina (comercial|de negocios)|business\.elmenuxfa|iniciar sesion|inicio sesion|entrar al panel|ir al panel|mi panel|privacidad|terminos( de uso)?|politica de privacidad|apk|aplicacion android|descarg\w* (la )?(apk|app)|app android)\b/.test(
      t,
    ) &&
    !/\b(pizza|hamburguesa|pedir|delivery|cerca de mi)\b/.test(t)
  ) {
    return res('how_start');
  }
  // Prospecto sin comercios: "cambiar precios" = necesita cuenta/panel, no lista de planes.
  if (
    !hasShops &&
    /\bcambia(r)? (el |los |la )?(precio|precios)\b/.test(t) &&
    /\b(producto|menu|sin cuenta|desde (este )?whatsapp|por (este )?chat)\b/.test(t)
  ) {
    return res('register');
  }
  if (/\b(cuanto cuesta|cuanto vale|precio|precios|plan(es)?|plan anual|plan mensual|mensualidad|tarifa mensual|suscripcion|costo|probar el sistema|prueba gratis|cuanto cobran|membresia|pagar un mes|cambiar de plan|dejo de pagar)\b/.test(t) &&
      !/\bdelivery\b/.test(t) && !/\bprecio(s)? en (bolivares|bs|dolares)\b/.test(t) && !/\bantes de hacer el pedido\b/.test(t) && !/\bcambia(r)? (el |los |la )?(precio|precios)\b/.test(t) && !/\bsubscripcion\b.*\bpago\b/.test(t)) {
    if (!/\bpedido\b/.test(t) || /\bcosto adicional\b/.test(t)) return res('pricing');
  }
  if (/\bcosto adicional\b|\bcomision\b|\bcobran por (cada )?pedido\b/.test(t)) return res('pricing');
  if (/\bcomo se realiza el pago de la suscripcion\b|\bpago de la suscripcion\b|\bcancelar el servicio\b/.test(t)) return res('pricing');
  if (/\bun ejemplo\b.*\b(menu|funcionando|funciona)\b|\bejemplo de menu\b|\bejemplo de como funciona\b/.test(t)) {
    return res('example_menu');
  }
  if (
    /\b(registrar|registrarme|registro|afiliar|afiliarme|contratar|darme de alta|unirme|incorporar|trabajar con ustedes|trabajar con elmenuxfa|poner mi (negocio|menu|restaurante)|menu digital para mi|tener mi (propio )?menu|quiero vender|formar parte|ser parte)\b/.test(t) ||
    /\b(meter mi (local|negocio|restaurante|comercio)|incluir mi (local|negocio|restaurante|comercio|menu)|publicar mis productos|quiero que mis productos)\b/.test(t) ||
    /\baparezc\w*.{0,24}(ahi|alla|elmenuxfa|plataforma|aplicacion|menu)\b/.test(t) ||
    /\bsalir en (elmenuxfa|la plataforma|su plataforma)\b/.test(t) ||
    /\b(salgo|aparezco) en\b/.test(t) && /\b(elmenuxfa|plataforma)\b/.test(t) ||
    /\bcomo (hago|puedo) para unirme\b/.test(t) ||
    /\bme interesa ser parte\b/.test(t) ||
    /\bque tengo que hacer para (unirme|registrar|aparecer|salir en elmenuxfa)\b/.test(t) ||
    /\b(mi restaurante|mi local|mi negocio|mis productos).{0,40}(elmenuxfa|plataforma|aplicacion)\b/.test(t) ||
    /\b(cuanto cuesta afiliar)\b/.test(t) ||
    /\b(tengo|tenemos) (un|una|mi) (negocio|restaurante|local|emprendimiento|pizzeria|hamburgueseria|cafeteria|panaderia|empanaderia|arepera|tienda)\b/.test(t) ||
    // "quiero q me pidan por whatsapp/ahí" = alta de negocio, no búsqueda de comida.
    /\b(quiero|qiero) (q |que )?(me )?pidan\b.*\b(whatsapp|por ahi|ahi|mi (negocio|local))\b/.test(t) ||
    /\bpara mi emprendimiento\b|\bpuedo registrar\b|\bcomo empiezo a cargar\b|\bcomo puedo empezar a cargar\b|\bvale la pena\b|\bexplique el funcionamiento antes\b/.test(t)
  ) {
    return res('register');
  }
  if (/\b(asistente virtual|asistentes? virtual(es)?|chatbot|bot de|asistente para (mis )?clientes|diferencia entre tener un menu)\b/.test(t) || /\bese asistente\b|\bel asistente puede\b|\bcada restaurante tiene su propio asistente\b/.test(t)) {
    return res('assistant_info');
  }
  if (isCapability && /\b(qr|codigo qr|foto|fotos|logo|colores|varios usuarios|empleados|dos restaurantes|excel|inventario|reportes|ventas|vendi|notificacion|imprimir|promocion|destacar|agotado|metodos de pago|dolares|tasa|delivery|retiro|computadora|telefono|celular|soporte|tiendas|cancelar|menu en|whatsapp|instagram|enlace|personalizado|mesas|pocos productos|configurar el menu|configure el menu|cliente puede ver)\b/.test(t)) {
    return res('feature');
  }
  if (/\b(qr|codigo qr)\b|\bimprimir mis\b|\bcompartir mi menu\b|\benlace personalizado\b/.test(t)) return res('feature');
  if (/\b(delivery|domicilio|retiro en tienda|retiro en el local)\b/.test(t) && /\b(sistema|funciona|configurar|mis propias|negocio que solo|mi negocio)\b/.test(t)) {
    return res('feature');
  }
  if (/\b(fotos|logo|colores|varios usuarios|empleados|excel|inventario|reportes|notificaciones|imprimir los pedidos|promociones|destacar|metodos de pago de mi negocio|importar|tiendas que venden|menu en dolares|pedidos por whatsapp|desde una computadora|desde mi telefono|atender los pedidos)\b/.test(t) && /\b(puedo|permite|sistema|tienen|funciona)\b/.test(t)) {
    return res('feature');
  }
  if (/\bsistema\b.*\b(permite|tiene|actualiza|funciona)\b|\bcomo funciona el control\b|\bque tengo que hacer para comenzar\b/.test(t)) {
    if (/\bcomenzar|empezar\b/.test(t)) return res('how_start');
    return res('feature');
  }

  // --- Consumer ---
  if (/\b(abierto|abiertos|abierta|abren|cierran)\b|\bhorario\b/.test(t)) {
    if (restaurantName || /\b(ese|este|el) (restaurante|local|negocio)\b/.test(t)) return res('hours_of', { openOnly: false });
    return res('open_now', { openOnly: true });
  }
  if (
    /\b(pago movil|zelle|efectivo|metodos? de pago|formas? de pago|acepta pago|acepta zelle|binance|punto de venta|transferencia)\b/.test(t) ||
    (/\b(como (?:pago|se paga|le pago|les pago|puedo pagar|hago para pagar|pagarle|pagarles)|con que (?:pago|se paga|puedo pagar)|(?:puedo|se puede) pagar)\b/.test(t) &&
      !/\b(suscripcion|plan|planes|mensualidad|membresia|elmenuxfa|kit)\b/.test(t))
  ) {
    const hint = /\bzelle\b/.test(t) ? 'zelle' : /\bpago movil\b/.test(t) ? 'pago movil' : /\befectivo\b/.test(t) ? 'efectivo' : null;
    if (/\bpagar en efectivo cuando llegue\b/.test(t)) return res('consumer_howto');
    return res('payments', { paymentHint: hint });
  }
  if (/\b(delivery|domicilio|a domicilio|envio|enviar a mi casa|hasta mi casa)\b/.test(t) && !hasShops) {
    return res('delivery_find');
  }
  if (/\b(delivery|domicilio|a domicilio)\b/.test(t) && hasShops && !merchantDomain(t, { mine: true })) {
    return res('delivery_find');
  }
  const tNoThisNumber = t.replace(/\beste numero\b/g, '');
  if (/\b(whatsapp|telefono|numero|contacto|llamar|ubicacion|direccion|donde queda|donde esta)\b/.test(tNoThisNumber) &&
      /\b(restaurante|negocio|local|pizzas|menu|ese|este|del|de la|su|sus)\b/.test(tNoThisNumber) &&
      !/\bnegocios? que trabaja\b/.test(t) || /\bcontacto de un negocio\b/.test(t)) {
    return res('contact_of');
  }
  if (/\bhablar (directamente )?con (el|una persona del|la persona del) (restaurante|local|negocio)\b|\bpersona del restaurante\b/.test(t)) {
    return res('contact_of');
  }
  if (/\b(recibir|conseguir|obtener|pasan|pasen|enviar)\b.*\b(enlace|link)\b.*\b(restaurante|negocio)\b/.test(t) && !/\bmi\b/.test(t)) {
    return res('menu_of');
  }
  if (/\b(link|enlace)\b.*\b(pedido|pedir)\b/.test(t) && !/\b(mi|mis)\b/.test(t)) return res('menu_of');
  if (/\b(cenar|cena|almuerzo|almorzar|comer|desayuno)\b/.test(t) && !restaurantName) return res('search_food');
  if (/\b(contacto|numero) (del|de ese|de este) (restaurante|negocio|local)\b|\bcontactar? al restaurante\b/.test(t)) {
    return res('contact_of');
  }
  if (/\bel enlace del menu no me abre\b|\bno me abre\b/.test(t)) return res('link_broken');
  if (/\b(menu|carta)\b/.test(t) && /\b(restaurante|negocio|local|enlace|link|pasame|pasan|pasen|enviar|enviame|quiero ver|quiero el|necesito|conseguir|digital)\b/.test(t) &&
      !/\bpara mi (negocio|restaurante)\b/.test(t) && !/\bmi (menu|negocio)\b/.test(t)) {
    return res('menu_of');
  }
  if (/\b(menu|carta)\b/.test(t) && restaurantName) return res('menu_of');
  if (/\b(tamano|ingredientes? adicionales?|extras?|no quiero cebolla|sin cebolla|opciones vegetarianas|dos por uno|factura|varias direcciones|para manana|para retirar|retirar el pedido|pagar en efectivo|sin registrarme|varias cosas|precios en bolivares|tasa que usa|por que no me aparecen|productos no aparecen|ya encontre el restaurante|retirar)\b/.test(t)) {
    if (!food) return res('consumer_howto');
  }
  if (/\b(compartir|enviar|mandar)\b.*\b(enlace|link|menu)\b.*\b(familia|amigo|otra persona|persona)\b/.test(t) || /\bcompartir un menu con otra persona\b/.test(t)) {
    return res('consumer_howto');
  }
  if (/\b(es el mismo|el menu que me enviaron)\b/.test(t)) return res('consumer_howto');

  // Any dish, not only the fixed list: "donde venden tequeños", "busco cachapas".
  let dishFood: FoodQuery | undefined = food;
  if (!dishFood && !restaurantName) {
    const dish = extractDishQuery(original);
    if (dish) dishFood = { category: null, query: dish, label: dish };
  }
  if (dishFood || /\b(restaurante|restaurantes|comer|comida|cenar|almorzar|almuerzo|cena|antojo|donde (consigo|puedo conseguir|hay)|hambre|pedir)\b/.test(t)) {
    if (/\b(que restaurantes|restaurantes (tienen|hay|registrados)|catalogo|directorio|listado)\b/.test(t) && !dishFood) {
      return res('browse_directory');
    }
    if (dishFood || /\b(comer|cenar|almorzar|almuerzo|cena|antojo|hambre|restaurante cerca|mas cercano)\b/.test(t)) {
      return res('search_food', dishFood && !food ? { food: dishFood } : {});
    }
    if (/\b(pedir|hacer (un )?pedido|como pido)\b/.test(t)) return res('order_howto');
    return res('browse_directory');
  }
  if (/\b(buscar restaurantes|ver los restaurantes|restaurantes que tienen|catalogo de negocios|buscar un negocio|encontrar un negocio|encontrar negocio)\b/.test(t)) {
    return res('browse_directory');
  }
  if (/\b(como (puedo )?(empezar|comenzar|utilizar sus servicios|usar el servicio)|como empiezo|que tengo que hacer para (comenzar|empezar)|no se como empezar|orientar|como puedo conseguir un menu digital)\b/.test(t)) {
    return res('how_start');
  }
  if (/\b(tienen servicio en|trabajan en|funciona en|cobertura|llegan a)\b/.test(t) || (cities.length > 0 && /\b(servicio|trabajan|tienen)\b/.test(t))) {
    return res('coverage');
  }
  if (/\b(para que sirve|que opciones tienen|que pueden hacer|en que me pueden ayudar|me interesa conocer|quiero conocer|conocer el servicio|necesito informacion|necesito ayuda|me pueden ayudar|me pueden orientar|informacion|me pasaron este numero|me recomendaron|me hablaron de ustedes|consultar varias cosas|usar el servicio si no tengo cuenta|cuenta para ver|necesito registrarme para ver|registrarme como cliente)\b/.test(t)) {
    return res('how_start');
  }
  if (/\b(pedir|pido|como pido)\b/.test(t)) return res('order_howto');
  if (/\bafiliado|afiliada\b/.test(t)) return res('how_start');
  if (/\bsi un restaurante esta afiliado|restaurante esta afiliado\b/.test(t)) return res('how_start');

  return res('unknown');
}
