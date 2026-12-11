import { Suspense } from 'react';

import { CitasPanelClient } from './CitasPanelClient';

export const metadata = {
  title: 'Citas Spa | El Menú XFA',
  robots: { index: false, follow: false },
};

export default function PanelCitasPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-3xl px-4 py-10 text-sm text-[#6B6F92]" style={{ background: '#F8F7FC', minHeight: '100dvh' }}>
          Cargando citas…
        </main>
      }
    >
      <CitasPanelClient />
    </Suspense>
  );
}
