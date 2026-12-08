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
        <main className="mx-auto max-w-3xl px-4 py-10 text-sm text-slate-300">
          Cargando citas…
        </main>
      }
    >
      <CitasPanelClient />
    </Suspense>
  );
}
