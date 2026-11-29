/**
 * Anti-repetition validator. When the MODEL reads that the person is telling us they were not
 * understood (the previous answer did not address what they asked), re-sending that same answer
 * (only the handoff link changes) is the worst possible reply. The model signals the complaint
 * (`repair`); the code only checks that the reply really is the same as the one just sent, and then
 * the reply owns the misunderstanding and asks in a different way. No phrase list anywhere: a user
 * who simply re-asks something that was answered correctly (no `repair`) gets the same answer.
 */

import type { WaMasterMemory } from '../types';

const URL_RE = /https?:\/\/\S+/gi;

/** The numbered options and the "0 Menú principal" line that close a reply (they are not the answer). */
const MENU_FOOTER_RE = /\n*(?:[1-9]️⃣ [^\n]*\n?)*0️⃣ Menú principal[\s\S]*$/;

/** Wording-insensitive fingerprint: no links (they carry a per-turn code), no menu footer, accents, case or spacing. */
export function replyFingerprint(text: string): string {
  return text
    .replace(MENU_FOOTER_RE, '')
    .replace(URL_RE, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The assistant messages sent right before the person's current message. */
export function previousAssistantBlock(memory: WaMasterMemory): string[] {
  const turns = memory.turns || [];
  let i = turns.length - 1;
  // Skip the current user turn(s) (already recorded when the brain runs).
  while (i >= 0 && turns[i]!.role === 'user') i--;
  const out: string[] = [];
  while (i >= 0 && turns[i]!.role === 'assistant') {
    out.unshift(turns[i]!.text);
    i--;
  }
  return out;
}

const MIN_CHARS = 30;

/** True when the new replies say the same as the previous block (ignoring links and formatting). */
export function sameAsPrevious(replies: string[], memory: WaMasterMemory): boolean {
  const now = replyFingerprint(replies.join(' '));
  if (now.length < MIN_CHARS) return false;
  const prev = replyFingerprint(previousAssistantBlock(memory).join(' '));
  return prev.length >= MIN_CHARS && now === prev;
}

/** What to say instead: own the misunderstanding and ask in a different way (never the same text). */
export function repairReply(hasShops: boolean): string {
  return hasShops
    ? 'Perdona, creo que no te estoy entendiendo bien 🙏 Cuéntamelo con otras palabras: ¿quieres consultar un dato de tu negocio (pedidos, ventas, horario), cambiar algo de tu menú, o buscar un restaurante? Si prefieres hablar con una persona, escribe *asesor*.'
    : 'Perdona, creo que no te estoy entendiendo bien 🙏 Cuéntamelo con otras palabras: ¿buscas un restaurante, quieres saber cómo funciona ElMenúXFA o tienes un negocio que quieres registrar? Si prefieres hablar con una persona, escribe *asesor*.';
}
