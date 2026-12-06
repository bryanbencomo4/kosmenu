'use client';

import {
  CheckCheck,
  Ellipsis,
  LayoutDashboard,
  MessageCircle,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  Search,
  Sun,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { marketingWhatsappDigits } from '../_lib/public-site-config';
import type { ChatThemeMode } from '../v/[id]/_components/chat/chat-theme';
import type { ThreadMeta } from './_lib/thread-store';

const BRAND_AVATAR = '/branding/elmenuxfa-avatar.png';
const WA_BOT_HREF = marketingWhatsappDigits ? `https://wa.me/${marketingWhatsappDigits}` : null;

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
  shopLogos?: Record<string, string>;
  theme: ChatThemeMode;
  mode: 'desktop' | 'mobile';
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  onBackToPanel: () => void;
  onOpenMenuInChat: () => void;
  onToggleTheme?: () => void;
};

/**
 * WhatsApp Desktop–style inbox ("elmenuxfa.com"):
 * - Dark: sidebar #111B21 / headers #202C33 / fields #2A3942 / accent #00A884
 * - Desktop: slim left rail + Chats list pane
 * - Mobile: full-screen inbox with bottom navigation + floating green FAB
 */
export function BusinessThreadsSidebar({
  threads,
  activeId,
  shopNames,
  shopLogos = {},
  theme,
  mode,
  onOpen,
  onDelete,
  onNew,
  onBackToPanel,
  onOpenMenuInChat,
  onToggleTheme,
}: SidebarProps) {
  const [query, setQuery] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const isDark = theme === 'dark';

  useEffect(() => {
    if (!moreOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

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
  const railBg = isDark ? '#111B21' : '#F0F2F5';
  const searchBg = isDark ? '#2A3942' : '#F0F2F5';
  const rowActiveBg = isDark ? '#2A3942' : '#F0F2F5';
  const rowHoverCls = isDark ? 'hover:bg-[#202C33]' : 'hover:bg-[#F5F6F6]';
  const greenBg = '#00A884';
  const greenFg = '#FFFFFF';
  const activePillBg = isDark ? '#005C4B' : '#D9FDD3';
  const activePillFg = isDark ? '#E9EDEF' : '#008069';

  const openWhatsApp = () => {
    if (!WA_BOT_HREF) return;
    window.open(WA_BOT_HREF, '_blank', 'noopener,noreferrer');
  };

  return (
    <aside
      className="relative flex h-full w-full flex-row overflow-hidden"
      style={{ backgroundColor: paneBg }}
      aria-label="Historial de chats"
      data-business-threads="1"
    >
      {/* Desktop: slim WhatsApp Desktop left navigation rail */}
      {mode === 'desktop' ? (
        <nav
          aria-label="Navegación principal"
          className="flex h-full w-[58px] shrink-0 flex-col items-center justify-between border-r py-3"
          style={{
            backgroundColor: railBg,
            borderColor: 'var(--chat-header-border)',
          }}
        >
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              title="Chats"
              aria-label={`Chats${threads.length > 0 ? `, ${threads.length} chats` : ''}`}
              aria-current="page"
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-full"
              style={{ backgroundColor: activePillBg, color: activePillFg }}
            >
              <MessageSquare className="h-[20px] w-[20px]" strokeWidth={2.1} aria-hidden />
            </button>

            <button
              type="button"
              onClick={onNew}
              title="Nuevo chat"
              aria-label="Nuevo chat"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--chat-text-muted)] transition hover:bg-black/5 hover:text-[var(--chat-text)] dark:hover:bg-white/10"
            >
              <MessageSquarePlus className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
            </button>

            <div className="relative" ref={moreRef}>
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                title="Más"
                aria-label="Más acciones"
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--chat-text-muted)] transition hover:bg-black/5 hover:text-[var(--chat-text)] dark:hover:bg-white/10"
              >
                <Ellipsis className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
              </button>
              {moreOpen ? (
                <div
                  role="menu"
                  className="absolute left-12 top-0 z-30 min-w-[180px] overflow-hidden rounded-xl border py-1 shadow-lg"
                  style={{
                    backgroundColor: isDark ? '#233138' : '#FFFFFF',
                    borderColor: 'var(--chat-header-border)',
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenMenuInChat();
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] text-[var(--chat-text)] transition hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <UtensilsCrossed className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />
                    Mi menú
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      onBackToPanel();
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] text-[var(--chat-text)] transition hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <LayoutDashboard className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />
                    Panel
                  </button>
                  {WA_BOT_HREF ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreOpen(false);
                        openWhatsApp();
                      }}
                      className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] text-[var(--chat-text)] transition hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <MessageCircle className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />
                      WhatsApp
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          {onToggleTheme ? (
            <button
              type="button"
              onClick={onToggleTheme}
              title={isDark ? 'Tema claro' : 'Tema oscuro'}
              aria-label={isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--chat-text-muted)] transition hover:bg-black/5 hover:text-[var(--chat-text)] dark:hover:bg-white/10"
            >
              {isDark ? (
                <Sun className="h-[19px] w-[19px]" strokeWidth={1.9} aria-hidden />
              ) : (
                <Moon className="h-[19px] w-[19px]" strokeWidth={1.9} aria-hidden />
              )}
            </button>
          ) : null}
        </nav>
      ) : null}

      {/* Main Chats column */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top bar — WhatsApp Desktop header chrome */}
        <div
          className="flex h-14 shrink-0 items-center justify-between gap-2 px-4 sm:h-[60px]"
          style={{
            paddingTop: 'env(safe-area-inset-top)',
            backgroundColor: isDark ? '#202C33' : '#FFFFFF',
          }}
        >
          <div className="min-w-0">
            <h2 className="truncate text-[22px] font-bold tracking-tight text-[var(--chat-text)]">
              elmenuxfa.com
            </h2>
            <p className="truncate text-[12px] leading-none text-[var(--chat-text-muted)]">
              {threads.length === 1 ? '1 chat' : `${threads.length} chats`}
            </p>
          </div>

          {mode === 'desktop' ? (
            <button
              type="button"
              onClick={onNew}
              title="Nuevo chat"
              aria-label="Nuevo chat"
              data-testid="business-new-chat"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full shadow-sm transition hover:brightness-105 active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00A884]"
              style={{ backgroundColor: greenBg, color: greenFg }}
            >
              <MessageSquarePlus className="h-[19px] w-[19px]" strokeWidth={2.2} aria-hidden />
            </button>
          ) : onToggleTheme ? (
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--chat-text)] transition hover:bg-black/5 dark:hover:bg-white/10"
            >
              {isDark ? (
                <Sun className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
              ) : (
                <Moon className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
              )}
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
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24 md:pb-3 [touch-action:pan-y]">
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
                const logo =
                  (t.comercioId && shopLogos[t.comercioId]) || BRAND_AVATAR;
                const primary = shop || t.title || 'Asistente del negocio';
                const secondary =
                  t.preview && t.preview !== primary
                    ? t.preview
                    : shop && t.title !== shop
                      ? t.title
                      : 'Asistente del negocio';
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
                      <span className="h-12 w-12 shrink-0 overflow-hidden rounded-full ring-1 ring-black/5 dark:ring-white/10">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={logo}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      </span>

                      <span className="min-w-0 flex-1 pr-6">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[15.5px] font-medium leading-snug text-[var(--chat-text)]">
                            {primary}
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

        {/* Mobile: WhatsApp Android floating green FAB above the bottom nav bar */}
        {mode === 'mobile' ? (
          <>
            <button
              type="button"
              onClick={onNew}
              aria-label="Nuevo chat"
              title="Nuevo chat"
              data-testid="business-new-chat-fab"
              className="absolute bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-4 z-20 inline-flex h-14 w-14 items-center justify-center rounded-2xl shadow-xl transition hover:brightness-105 active:scale-95"
              style={{ backgroundColor: greenBg, color: greenFg }}
            >
              <MessageSquarePlus className="h-6 w-6" strokeWidth={2.2} aria-hidden />
            </button>

            {/* Mobile: authentic WhatsApp Android Bottom Navigation Bar (100% functional) */}
            <nav
              aria-label="Navegación"
              className="grid shrink-0 border-t px-1 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
              style={{
                backgroundColor: paneBg,
                borderColor: 'var(--chat-header-border)',
                gridTemplateColumns: WA_BOT_HREF ? 'repeat(4, minmax(0, 1fr))' : 'repeat(3, minmax(0, 1fr))',
              }}
              data-testid="business-mobile-bottom-nav"
            >
              {/* 1. Chats (active) */}
              <button
                type="button"
                aria-current="page"
                aria-label={
                  threads.length === 1 ? 'Chats, 1 chat' : `Chats, ${threads.length} chats`
                }
                className="flex flex-col items-center justify-center gap-1 text-[var(--chat-text)]"
              >
                <span
                  className="relative inline-flex h-8 w-16 items-center justify-center rounded-full"
                  style={{ backgroundColor: activePillBg, color: activePillFg }}
                >
                  <MessageSquare className="h-[20px] w-[20px]" strokeWidth={2.2} aria-hidden />
                </span>
                <span className="text-[12px] font-semibold leading-none">
                  {threads.length > 0
                    ? `${threads.length > 99 ? '99+' : threads.length} chats`
                    : 'Chats'}
                </span>
              </button>

              {/* 2. Mi menú */}
              <button
                type="button"
                onClick={onOpenMenuInChat}
                className="flex flex-col items-center justify-center gap-1 text-[var(--chat-text-muted)] active:opacity-80"
              >
                <span className="inline-flex h-8 w-16 items-center justify-center rounded-full">
                  <UtensilsCrossed className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
                </span>
                <span className="text-[12px] font-medium leading-none">Mi menú</span>
              </button>

              {/* 3. Panel admin */}
              <button
                type="button"
                onClick={onBackToPanel}
                className="flex flex-col items-center justify-center gap-1 text-[var(--chat-text-muted)] active:opacity-80"
              >
                <span className="inline-flex h-8 w-16 items-center justify-center rounded-full">
                  <LayoutDashboard className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
                </span>
                <span className="text-[12px] font-medium leading-none">Panel</span>
              </button>

              {/* 4. Volver a WhatsApp */}
              {WA_BOT_HREF ? (
                <button
                  type="button"
                  onClick={openWhatsApp}
                  className="flex flex-col items-center justify-center gap-1 text-[var(--chat-text-muted)] active:opacity-80"
                >
                  <span className="inline-flex h-8 w-16 items-center justify-center rounded-full">
                    <MessageCircle className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
                  </span>
                  <span className="text-[12px] font-medium leading-none">WhatsApp</span>
                </button>
              ) : null}
            </nav>
          </>
        ) : null}
      </div>
    </aside>
  );
}
