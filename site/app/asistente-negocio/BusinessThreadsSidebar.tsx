'use client';

import {
  CheckCheck,
  MessageSquare,
  Search,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import type { ChatThemeMode } from '../v/[id]/_components/chat/chat-theme';
import type { ThreadMeta } from './_lib/thread-store';

function whenLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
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
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  /** Provided when rendered as a mobile drawer or collapsible panel. */
  onClose?: () => void;
};

/**
 * WhatsApp Web–style conversation list pane ("Chats").
 * Uses Meta / WhatsApp light & dark surfaces, search pill, compose icon,
 * double-check last-message previews, and inset row dividers.
 */
export function BusinessThreadsSidebar({
  threads,
  activeId,
  shopNames,
  theme,
  onOpen,
  onDelete,
  onNew,
  onClose,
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

  const paneBg = isDark ? '#111B21' : '#FFFFFF';
  const searchBg = isDark ? '#202C33' : '#F0F2F5';
  const rowActiveBg = isDark ? '#2A3942' : '#F0F2F5';
  const rowHoverCls = isDark ? 'hover:bg-[#202C33]' : 'hover:bg-[#F5F6F6]';
  const iconBtn =
    'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--chat-text-muted)] transition hover:bg-[color-mix(in_srgb,var(--chat-text)_8%,transparent)] hover:text-[var(--chat-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--chat-send)]';

  return (
    <aside
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: paneBg }}
      aria-label="Historial de chats"
      data-business-threads="1"
    >
      {/* Top header — matches ChatHeader height (56px / 64px) for seamless WhatsApp Web alignment */}
      <div
        className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-4 sm:h-16"
        style={{
          backgroundColor: 'var(--chat-header)',
          borderColor: 'var(--chat-header-border)',
          paddingTop: 'env(safe-area-inset-top)',
        }}
      >
        <h2 className="text-[19px] font-bold tracking-tight text-[var(--chat-text)]">
          Chats
        </h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onNew}
            className={iconBtn}
            title="Nuevo chat"
            aria-label="Nuevo chat"
            data-testid="business-new-chat"
          >
            <SquarePen className="h-[20px] w-[20px]" strokeWidth={2} aria-hidden />
          </button>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className={iconBtn}
              title="Cerrar lista de chats"
              aria-label="Cerrar lista de chats"
            >
              <X className="h-[20px] w-[20px]" strokeWidth={2} aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      {/* WhatsApp Web search bar */}
      <div
        className="shrink-0 border-b px-3 py-2"
        style={{ borderColor: 'var(--chat-header-border)' }}
      >
        <div
          className="flex h-9 items-center gap-2.5 rounded-lg px-3"
          style={{ backgroundColor: searchBg }}
        >
          <Search
            className="h-4 w-4 shrink-0 text-[var(--chat-text-muted)]"
            strokeWidth={2}
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar un chat"
            aria-label="Buscar un chat"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--chat-text)] placeholder:text-[var(--chat-text-muted)] focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Limpiar búsqueda"
              className="text-[var(--chat-text-muted)] hover:text-[var(--chat-text)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      {/* Chat list */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [touch-action:pan-y]">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <div
              className="mb-3 grid h-12 w-12 place-items-center rounded-full"
              style={{
                backgroundColor: isDark ? 'rgba(0,168,132,0.14)' : 'rgba(0,168,132,0.10)',
                color: '#00A884',
              }}
            >
              <MessageSquare className="h-5 w-5" strokeWidth={1.9} aria-hidden />
            </div>
            <p className="text-[14px] font-medium text-[var(--chat-text)]">
              {query ? 'Sin resultados' : 'Tus conversaciones'}
            </p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--chat-text-muted)]">
              {query
                ? 'Prueba con otra palabra.'
                : 'Cada tema que abras desde WhatsApp o aquí queda guardado por separado.'}
            </p>
            {!query ? (
              <button
                type="button"
                onClick={onNew}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold transition active:scale-[0.98]"
                style={{
                  backgroundColor: 'var(--chat-send)',
                  color: 'var(--chat-send-fg)',
                }}
              >
                <SquarePen className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
                Nuevo chat
              </button>
            ) : null}
          </div>
        ) : (
          <ul role="list">
            {filtered.map((t) => {
              const active = t.id === activeId;
              const shop = (t.comercioId && shopNames[t.comercioId]) || '';
              const secondary = t.preview || (shop ? `${shop} · ${t.count} mensajes` : `${t.count} mensajes`);
              return (
                <li
                  key={t.id}
                  className={`group relative flex items-center transition-colors ${active ? '' : rowHoverCls}`}
                  style={active ? { backgroundColor: rowActiveBg } : undefined}
                >
                  <button
                    type="button"
                    onClick={() => onOpen(t.id)}
                    aria-current={active ? 'page' : undefined}
                    data-thread-id={t.id}
                    className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left"
                  >
                    {/* WhatsApp-style circular avatar */}
                    <span
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors"
                      style={{
                        backgroundColor: active
                          ? 'rgba(0,168,132,0.18)'
                          : isDark
                            ? '#202C33'
                            : '#E9EDEF',
                        color: active ? '#00A884' : 'var(--chat-text-muted)',
                      }}
                      aria-hidden
                    >
                      <MessageSquare className="h-[19px] w-[19px]" strokeWidth={1.9} />
                    </span>

                    {/* Inset content column with bottom WhatsApp divider */}
                    <span
                      className="min-w-0 flex-1 border-b py-0.5 pr-6"
                      style={{ borderColor: 'var(--chat-header-border)' }}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[15px] font-medium leading-snug text-[var(--chat-text)]">
                          {t.title}
                        </span>
                        <span
                          className="shrink-0 text-[11.5px] leading-none"
                          style={{ color: active ? '#00A884' : 'var(--chat-text-muted)' }}
                        >
                          {whenLabel(t.updatedAt)}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 text-[13px] leading-snug text-[var(--chat-text-muted)]">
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
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-[var(--chat-text-muted)] opacity-70 transition hover:bg-black/5 hover:text-rose-500 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 dark:hover:bg-white/10"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={1.9} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
