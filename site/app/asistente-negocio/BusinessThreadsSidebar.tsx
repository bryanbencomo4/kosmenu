'use client';

import {
  ArrowLeft,
  CheckCheck,
  MessageSquarePlus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import type { ChatThemeMode } from '../v/[id]/_components/chat/chat-theme';
import type { ThreadMeta } from './_lib/thread-store';

const BRAND_AVATAR = '/branding/elmenuxfa-avatar.png';

function whenLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit' });
  }
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (d.toDateString() === yesterday.toDateString()) return 'Ayer';
  return d.toLocaleDateString('es', { day: 'numeric', month: 'short' });
}

type SidebarProps = {
  threads: ThreadMeta[];
  activeId: string | null;
  shopNames: Record<string, string>;
  theme: ChatThemeMode;
  mode: 'desktop' | 'mobile';
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  /** Mobile: go back to the panel home (app.elmenuxfa.com/). */
  onBackToPanel?: () => void;
};

/**
 * Modern Meta WhatsApp–style conversation list ("Chats"):
 * - Neutral charcoal (#161717) dark / pure white (#FFFFFF) light surface
 * - Seamless header + rounded-full search pill (no harsh horizontal dividers)
 * - Floating rounded-xl chat rows (#2E2F2F active) with 48px avatars & no row dividers
 * - Vibrant Meta green (#21C063) New Chat button (top-right on desktop, Android FAB on mobile)
 */
export function BusinessThreadsSidebar({
  threads,
  activeId,
  shopNames,
  theme,
  mode,
  onOpen,
  onDelete,
  onNew,
  onBackToPanel,
}: SidebarProps) {
  const [query, setQuery] = useState('');
  const isDark = theme === 'dark';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => {
      const shop = (t.comercioId && shopNames[t.comercioId]) || '';
      return (
        t.title.toLowerCase().includes(q) ||
        (t.preview || '').toLowerCase().includes(q) ||
        shop.toLowerCase().includes(q)
      );
    });
  }, [query, shopNames, threads]);

  const paneBg = isDark ? '#161717' : '#FFFFFF';
  const searchBg = isDark ? '#2E2F2F' : '#F0F2F5';
  const rowActiveBg = isDark ? '#2E2F2F' : '#F0F2F5';
  const rowHoverCls = isDark ? 'hover:bg-[#222323]' : 'hover:bg-[#F5F6F6]';
  const greenBg = isDark ? '#21C063' : '#1DAB61';
  const greenFg = isDark ? '#0B141A' : '#FFFFFF';

  return (
    <aside
      className="relative flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: paneBg }}
      aria-label="Historial de chats"
      data-business-threads="1"
    >
      {/* Seamless top bar (matches WhatsApp Desktop & Android Chats header) */}
      <div
        className="flex h-14 shrink-0 items-center justify-between gap-2 px-4 sm:h-[60px]"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <div className="flex items-center gap-2">
          {mode === 'mobile' && onBackToPanel ? (
            <button
              type="button"
              onClick={onBackToPanel}
              aria-label="Volver al panel"
              className="inline-flex h-9 w-9 -ml-1.5 items-center justify-center rounded-full text-[var(--chat-text)] transition hover:bg-black/5 dark:hover:bg-white/10"
            >
              <ArrowLeft className="h-[21px] w-[21px]" strokeWidth={2} aria-hidden />
            </button>
          ) : null}
          <h2 className="text-[22px] font-bold tracking-tight text-[var(--chat-text)]">
            Chats
          </h2>
        </div>

        {/* Desktop: vibrant Meta green circular New Chat button (matches WhatsApp Desktop top-right) */}
        {mode === 'desktop' ? (
          <button
            type="button"
            onClick={onNew}
            title="Nuevo chat"
            aria-label="Nuevo chat"
            data-testid="business-new-chat"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full shadow-sm transition hover:brightness-105 active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#21C063]"
            style={{ backgroundColor: greenBg, color: greenFg }}
          >
            <MessageSquarePlus className="h-[19px] w-[19px]" strokeWidth={2.2} aria-hidden />
          </button>
        ) : null}
      </div>

      {/* WhatsApp rounded-full search pill */}
      <div className="shrink-0 px-3 pb-2.5 pt-0.5">
        <div
          className="flex h-10 items-center gap-2.5 rounded-full px-3.5"
          style={{ backgroundColor: searchBg }}
        >
          <Search
            className="h-[17px] w-[17px] shrink-0 text-[var(--chat-text-muted)]"
            strokeWidth={2}
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar un chat"
            aria-label="Buscar un chat"
            className="min-w-0 flex-1 bg-transparent text-[14.5px] text-[var(--chat-text)] placeholder:text-[var(--chat-text-muted)] focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Limpiar búsqueda"
              className="text-[var(--chat-text-muted)] hover:text-[var(--chat-text)]"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      {/* Chat list — floating rounded-xl rows, no harsh dividers */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-20 md:pb-3 [touch-action:pan-y]">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <p className="text-[14.5px] font-medium text-[var(--chat-text)]">
              {query ? 'Sin resultados' : 'Sin chats anteriores'}
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--chat-text-muted)]">
              {query
                ? 'Prueba con otra palabra.'
                : 'Cada tema que abras desde WhatsApp o aquí queda guardado por separado.'}
            </p>
          </div>
        ) : (
          <ul role="list" className="space-y-0.5">
            {filtered.map((t) => {
              const active = t.id === activeId;
              const shop = (t.comercioId && shopNames[t.comercioId]) || '';
              const secondary =
                t.preview && t.preview !== t.title
                  ? t.preview
                  : shop || 'Asistente del negocio';
              return (
                <li
                  key={t.id}
                  className={`group relative mx-2 flex items-center rounded-xl transition-colors ${active ? '' : rowHoverCls}`}
                  style={active ? { backgroundColor: rowActiveBg } : undefined}
                >
                  <button
                    type="button"
                    onClick={() => onOpen(t.id)}
                    aria-current={active ? 'page' : undefined}
                    data-thread-id={t.id}
                    className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left"
                  >
                    {/* 48px WhatsApp circular avatar */}
                    <span className="h-12 w-12 shrink-0 overflow-hidden rounded-full ring-1 ring-black/5 dark:ring-white/10">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={BRAND_AVATAR}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    </span>

                    <span className="min-w-0 flex-1 pr-6">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[15.5px] font-medium leading-snug text-[var(--chat-text)]">
                          {t.title}
                        </span>
                        <span className="shrink-0 text-[12px] leading-none text-[var(--chat-text-muted)]">
                          {whenLabel(t.updatedAt)}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 text-[13.5px] leading-snug text-[var(--chat-text-muted)]">
                        {t.lastRole === 'user' ? (
                          <CheckCheck
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: '#53BDEB' }}
                            strokeWidth={2.2}
                            aria-hidden
                          />
                        ) : null}
                        <span className="truncate">{secondary}</span>
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-label="Eliminar conversación"
                    title="Eliminar chat"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(t.id);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-[var(--chat-text-muted)] opacity-60 transition hover:bg-black/5 hover:text-rose-500 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 dark:hover:bg-white/10"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={1.9} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Mobile: authentic WhatsApp Android floating green FAB for New Chat */}
      {mode === 'mobile' ? (
        <button
          type="button"
          onClick={onNew}
          aria-label="Nuevo chat"
          title="Nuevo chat"
          data-testid="business-new-chat-fab"
          className="absolute bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-4 z-20 inline-flex h-14 w-14 items-center justify-center rounded-2xl shadow-xl transition hover:brightness-105 active:scale-95"
          style={{ backgroundColor: greenBg, color: greenFg }}
        >
          <MessageSquarePlus className="h-6 w-6" strokeWidth={2.2} aria-hidden />
        </button>
      ) : null}
    </aside>
  );
}
