/**
 * "Registrar un nuevo menú": a person (with or without a business linked to this number) wants to
 * register one more menu, either in the same account (a second one) or as a fully independent
 * business (another number / another account, e.g. for someone else).
 *
 * This is only the cheap fast path for the numbered option and for obvious wording; the intelligent
 * router (when on) understands the free-form variants. The WhatsApp side only GUIDES: it never
 * writes business data, the registration itself happens in the web assistant with the owner's session.
 */
import { fold, foldColloquial } from './topics';

export type NewMenuTurn = 'start' | 'same_account' | 'independent';

const ACT = /\b(registr|crea|crear|agreg|anad|mont|arm|abr|sum|asoci|inscrib|dar de alta|subir)\w*/;
const OBJECT = /\b(menu|menus|negocio|negocios|local|locales|restaurante|tienda|sucursal|comercio)\b/;
const NOVELTY = /\b(nuevo|nueva|otro|otra|otros|otras|segundo|segunda|adicional|independiente|aparte|distinto|distinta|diferente)\b/;
/** Other things that are added or created for a business: those are not a new menu. */
const NOT_A_NEW_MENU =
  /\b(producto|productos|plato|platos|categoria|categorias|foto|fotos|precio|precios|combo|bebida|bebidas|promocion|promociones|oferta|ofertas|descuento|cupon|qr|kit|portamenu|pedido|pedidos|comer|pedir|antojo|cuenta bancaria|metodo de pago|pago)\b/;
const INDEPENDENT =
  /\b(independiente|aparte|otro numero|otro telefono|otra cuenta|otro correo|numero distinto|numero diferente|cuenta distinta|cuenta diferente|de otra persona|de un cliente|para un cliente|para otra persona|para un amigo|para otro dueno|a otro negocio|sin relacion)\b/;
const SAME_ACCOUNT =
  /\b(misma cuenta|mi cuenta|mismo numero|este numero|asociado a mi|asociada a mi|asociados a mi|segundo menu|segundo negocio|dos menus|dos negocios|ademas del mio|ademas de este)\b/;

export function newMenuTurn(text: string): NewMenuTurn | null {
  const x = foldColloquial(fold(text));
  if (!x || x.length > 240) return null;
  if (NOT_A_NEW_MENU.test(x)) return null;
  if (!ACT.test(x) || !OBJECT.test(x) || !NOVELTY.test(x)) return null;
  if (INDEPENDENT.test(x)) return 'independent';
  if (SAME_ACCOUNT.test(x)) return 'same_account';
  return 'start';
}
