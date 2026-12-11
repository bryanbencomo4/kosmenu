import type { ReactNode } from 'react';

export const metadata = {
  title: 'Conversaciones | El Menú XFA',
  robots: { index: false, follow: false },
};

/**
 * Shell for /panel/* — conversation detail mounts a full-screen chat that
 * reuses the consumer WhatsApp theme; keep this chrome minimal so it does not
 * fight that UI on mobile.
 */
export default function PanelLayout({ children }: { children: ReactNode }) {
  // Keep chrome minimal: conversation UIs bring their own WhatsApp theme;
  // citas and other panel pages paint their own background.
  return (
    <div className="min-h-[100dvh]" style={{ fontFamily: 'var(--chat-font, Segoe UI, Helvetica Neue, Helvetica, Arial, sans-serif)' }}>
      {children}
    </div>
  );
}
