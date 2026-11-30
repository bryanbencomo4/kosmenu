'use client';

import {
  CheckCheck,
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
import { useMemo, useState } from 'react';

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
 * Modern Meta WhatsApp–style inbox ("elmenuxfa.com"):
 * - Neutral charcoal (#161717) dark / pure white (#FFFFFF) light surface
 * - Desktop: slim WhatsApp left rail (Chats, Mi menú, Panel, WhatsApp) + Chats list pane
 * - Mobile: full-screen WhatsApp Android inbox with bottom navigation bar + floating green FAB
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
  onOpenMenuInChat,
  onToggleTheme,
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
  const railBg = isDark ? '#1D1F1F' : '#F7F8FA';
  const searchBg = isDark ? '#2E2F2F' : '#F0F2F5';
  const rowActiveBg = isDark ? '#2E2F2F' : '#F0F2F5';
  const rowHoverCls = isDark ? 'hover:bg-[#222323]' : 'hover:bg-[#F5F6F6]';
  const greenBg = isDark ? '#21C063' : '#1DAB61';
  const greenFg = isDark ? '#0B141A' : '#FFFFFF';
  const activePillBg = isDark ? '#103529' : '#D9FDD3';
  const activePillFg = isDark ? '#25D366' : '#008069';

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
              aria-label="Chats"
              aria-current="page"
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-full"
              style={{ backgroundColor: activePillBg, color: activePillFg }}
            >
              <MessageSquare className="h-[20px] w-[20px]" strokeWidth={2.1} aria-hidden />
              {threads.length > 0 ? (
                <span
                  className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-bold leading-none"
                  style={{ backgroundColor: greenBg, color: greenFg }}
                >
                  {threads.length > 99 ? '99+' : threads.length}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={onOpenMenuInChat}
              title="Ver mi menú"
              aria-label="Ver mi menú"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--chat-text-muted)] transition hover:bg-black/5 hover:text-[var(--chat-text)] dark:hover:bg-white/10"
            >
              <UtensilsCrossed className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
            </button>

            <button
              type="button"
              onClick={onBackToPanel}
              title="Ir al panel de administración"
              aria-label="Ir al panel de administración"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--chat-text-muted)] transition hover:bg-black/5 hover:text-[var(--chat-text)] dark:hover:bg-white/10"
            >
              <LayoutDashboard className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
            </button>

            {WA_BOT_HREF ? (
              <button
                type="button"
                onClick={openWhatsApp}
                title="Volver a WhatsApp"
                aria-label="Volver a WhatsApp"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--chat-text-muted)] transition hover:bg-black/5 hover:text-[#25D366] dark:hover:bg-white/10"
              >
                <MessageCircle className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden />
              </button>
            ) : null}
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
        {/* Seamless top bar — "elmenuxfa.com" just like WhatsApp Android/Desktop */}
        <div
          className="flex h-14 shrink-0 items-center justify-between gap-2 px-4 sm:h-[60px]"
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          <h2 className="truncate text-[22px] font-bold tracking-tight text-[var(--chat-text)]">
            elmenuxfa.com
          </h2>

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
                className="flex flex-col items-center justify-center gap-1 text-[var(--chat-text)]"
              >
                <span
                  className="relative inline-flex h-8 w-16 items-center justify-center rounded-full"
                  style={{ backgroundColor: activePillBg, color: activePillFg }}
                >
                  <MessageSquare className="h-[20px] w-[20px]" strokeWidth={2.2} aria-hidden />
                  {threads.length > 0 ? (
                    <span
                      className="absolute right-2.5 top-0.5 grid h-[17px] min-w-[17px] place-items-center rounded-full px-1 text-[10px] font-bold leading-none"
                      style={{ backgroundColor: greenBg, color: greenFg }}
                    >
                      {threads.length > 99 ? '99+' : threads.length}
                    </span>
                  ) : null}
                </span>
                <span className="text-[12px] font-semibold leading-none">Chats</span>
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
