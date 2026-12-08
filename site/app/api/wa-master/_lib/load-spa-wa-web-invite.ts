import 'server-only';

import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import {
  isSpaWaWebInviteEnabled,
  resolveAssistantConfigFromCommerceRow,
  type SpaWaWebInviteTarget,
} from './spa-wa-web-invite';

/**
 * Load Spa WA→web invite target for a commerce id (preview/prod DB).
 * Returns null when missing, not Spa, or invite component off.
 */
export async function loadSpaWaWebInviteTarget(
  comercioId: string,
): Promise<SpaWaWebInviteTarget | null> {
  const id = (comercioId || '').trim();
  if (!id) return null;
  try {
    const sb = getServiceSupabaseClient();
    const { data, error } = await sb
      .from('comercios')
      .select(
        'id,slug,nombre,assistant_operation_template,assistant_custom_instructions,assistant_welcome_message,assistant_enabled_components',
      )
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return null;
    const config = resolveAssistantConfigFromCommerceRow(data);
    if (!isSpaWaWebInviteEnabled(config)) return null;
    const slug = typeof data.slug === 'string' ? data.slug.trim() : '';
    if (!slug) return null;
    return {
      comercioId: String(data.id),
      slug,
      nombre: typeof data.nombre === 'string' ? data.nombre : '',
      config,
    };
  } catch {
    return null;
  }
}
