/**
 * When a chat should keep going, and how to label the day of a message.
 *
 * A new question that does not share the previous topic starts a new conversation.
 * The same topic keeps going, and a day chip ("Hoy", "Ayer", the weekday, the date)
 * makes the gap visible. Reopening without a new question always keeps the thread.
 */

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** Words that appear in almost every message and must not count as "the same topic". */
const STOP = new Set([
  'hola', 'buenas', 'buenos', 'dias', 'tardes', 'noches', 'hey', 'gracias', 'ok', 'okay', 'dale',
  'listo', 'porfa', 'favor', 'porfavor', 'quiero', 'quisiera', 'busco', 'buscar', 'dame', 'dime',
  'ver', 'una', 'uno', 'unos', 'unas', 'para', 'por', 'con', 'sin', 'del', 'los', 'las', 'que',
  'como', 'donde', 'cuando', 'esto', 'esta', 'este', 'eso', 'esa', 'ese', 'aqui', 'alla', 'muy',
  'mas', 'pero', 'porque', 'tengo', 'tiene', 'hacer', 'puedo', 'puede', 'puedes', 'necesito',
  'sobre', 'desde', 'hasta', 'tambien', 'solo', 'ahora', 'hoy', 'ayer',
]);

function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function stem(word: string): string {
  return word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word;
}

/** Known handoff operation codes, so "membership" matches a chat that said "mi plan". */
const OP_WORDS: Array<[RegExp, string]> = [
  [/\bmembership\b/, 'membresia plan renovar vence pago'],
  [/\bedit_price\b/, 'precio'],
  [/\bset_hours\b|\bhours\b/, 'horario'],
  [/\bdelivery\b/, 'delivery domicilio envio'],
  [/\bpromo\b/, 'promocion descuento'],
  [/\bstaff\b/, 'equipo empleado'],
  [/\border\b/, 'pedido'],
];

export function contentTokens(text: string): string[] {
  const expanded = OP_WORDS.reduce((acc, [re, words]) => (re.test(acc) ? `${acc} ${words}` : acc), fold(text));
  const out: string[] = [];
  for (const raw of expanded.split(/[^a-z0-9ñ]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

export function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Local calendar day, `YYYY-MM-DD`. */
export function chatDayKey(ts: number): string {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * WhatsApp-style day label: Hoy, Ayer, the weekday for the last week, otherwise
 * "29 de noviembre" (with the year when it is not the current one).
 */
export function chatDayLabel(ts: number, now = Date.now()): string {
  if (chatDayKey(ts) === chatDayKey(now)) return 'Hoy';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (chatDayKey(ts) === chatDayKey(yesterday.getTime())) return 'Ayer';
  const d = new Date(ts);
  const ageDays = Math.round((startOfLocalDay(now) - startOfLocalDay(ts)) / 86_400_000);
  if (ageDays > 1 && ageDays < 7) {
    const name = WEEKDAYS[d.getDay()] ?? '';
    return name.charAt(0).toUpperCase() + name.slice(1);
  }
  const base = `${d.getDate()} de ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? base : `${base} de ${d.getFullYear()}`;
}

/**
 * True when the incoming question continues the open conversation.
 * No new question (empty of content words) keeps the conversation.
 * A question that shares no topic word with the recent messages starts a new one.
 */
export function conversationContinues(input: {
  recentTexts: string[];
  incoming: string;
}): boolean {
  const incomingTokens = contentTokens(input.incoming);
  if (incomingTokens.length === 0) return true;
  const recent = new Set(input.recentTexts.flatMap(contentTokens));
  if (recent.size === 0) return false;
  return incomingTokens.some((token) => recent.has(token));
}
