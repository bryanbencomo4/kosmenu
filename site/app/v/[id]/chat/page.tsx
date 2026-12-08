'use client';

/**
 * Durable public chat entry.
 *
 * Free Serveo / similar tunnels strip `?chatbot=1` on their browser warning
 * interstitial. A path segment survives that hop; we then client-replace onto
 * the canonical `?chatbot=1` query the menu page already understands.
 */

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';

export default function PublicChatEntryPage() {
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  const id = (params?.id ?? '').trim();

  useEffect(() => {
    if (!id) return;
    router.replace(`/v/${encodeURIComponent(id)}?chatbot=1`);
  }, [id, router]);

  return (
    <main
      className="grid min-h-[100svh] place-items-center bg-[var(--background,#0b0f17)] text-sm text-white/70"
      aria-busy="true"
      data-chatbot-entry="path"
    >
      Abriendo el asistente…
    </main>
  );
}
