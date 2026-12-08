'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import { usePanelSession } from '../_lib/usePanelSession';

type Appointment = {
  id: string;
  serviceName: string;
  preferredStartAt: string;
  customerName: string;
  customerPhone: string | null;
  status: string;
  proposedStartAt: string | null;
  merchantNote: string | null;
  createdAt: string;
};

type Notif = {
  id: string;
  appointmentId: string;
  channel: string;
  eventType: string;
  body: string;
  createdAt: string;
};

type ShopOption = { id: string; nombre: string; role: string };

function fmt(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-VE', { dateStyle: 'medium', timeStyle: 'short' });
}

export function CitasPanelClient() {
  const { token, ready, email, signOut } = usePanelSession();
  const searchParams = useSearchParams();
  const queryComercioId = (searchParams.get('comercioId') || '').trim();
  const [shops, setShops] = useState<ShopOption[]>([]);
  const [comercioId, setComercioId] = useState('');
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [notifications, setNotifications] = useState<Notif[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [proposeFor, setProposeFor] = useState<string | null>(null);
  const [proposeIso, setProposeIso] = useState('');
  const [note, setNote] = useState('');

  const authHeaders = useCallback((): HeadersInit => {
    if (!token) return {};
    return { Authorization: `Bearer ${token}` };
  }, [token]);

  const loadShops = useCallback(async () => {
    if (!token) return;
    const res = await fetch('/api/panel/conversaciones/me', {
      headers: authHeaders(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      comercios?: ShopOption[];
    } | null;
    const list = Array.isArray(data?.comercios) ? data!.comercios! : [];
    setShops(list);
    const preferred =
      list.find((s) => s.id === queryComercioId)?.id ||
      list.find((s) => s.id === comercioId)?.id ||
      list[0]?.id ||
      '';
    if (preferred && preferred !== comercioId) setComercioId(preferred);
  }, [authHeaders, comercioId, queryComercioId, token]);

  const loadCitas = useCallback(async () => {
    if (!token || !comercioId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/panel/citas?comercioId=${encodeURIComponent(comercioId)}`,
        { headers: authHeaders(), cache: 'no-store' },
      );
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        migrationPending?: boolean;
        appointments?: Appointment[];
        notifications?: Notif[];
      };
      if (!res.ok || !data.ok) {
        setError(
          data.migrationPending
            ? 'Migración de citas pendiente en esta base (preview).'
            : data.error || 'No se pudieron cargar las citas.',
        );
        setAppointments([]);
        return;
      }
      setAppointments(data.appointments || []);
      setNotifications(data.notifications || []);
    } catch {
      setError('No se pudieron cargar las citas.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, comercioId, token]);

  useEffect(() => {
    if (!ready || !token) return;
    void loadShops();
  }, [ready, token, loadShops]);

  useEffect(() => {
    if (!ready || !token || !comercioId) return;
    void loadCitas();
  }, [ready, token, comercioId, loadCitas]);

  const decide = async (
    appointmentId: string,
    action: 'confirm' | 'reject' | 'propose_reschedule' | 'cancel',
  ) => {
    if (!token || !comercioId) return;
    setStatus(null);
    setError(null);
    try {
      const res = await fetch('/api/panel/citas', {
        method: 'PATCH',
        headers: {
          ...authHeaders(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          comercioId,
          appointmentId,
          action,
          proposedStartAt:
            action === 'propose_reschedule' ? proposeIso : null,
          merchantNote: note || null,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(
          data.error === 'slot_unavailable'
            ? 'Ese horario choca con otra cita ya confirmada.'
            : data.error || 'No se pudo actualizar.',
        );
        return;
      }
      setStatus(
        'Actualizado. Notificación registrada (WhatsApp real solo si el teléfono está en allowlist; si no, queda en sim).',
      );
      setProposeFor(null);
      setProposeIso('');
      setNote('');
      await loadCitas();
    } catch {
      setError('No se pudo actualizar.');
    }
  };

  if (!ready) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 text-sm text-slate-300">
        Cargando sesión…
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-[100dvh] max-w-3xl px-4 py-8 text-slate-100">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-emerald-400/90">
            Spa · citas
          </p>
          <h1 className="text-2xl font-semibold text-white">
            Solicitudes de cita
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Confirma, rechaza o propone otro horario. El bot no confirma solo.
            Notificaciones: WhatsApp real si el teléfono está allowlisted; si no, canal sim.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <Link
            href={`/panel/asistente${comercioId ? `?comercioId=${encodeURIComponent(comercioId)}` : ''}`}
            className="rounded-lg border border-slate-600 px-3 py-1.5"
          >
            Builder
          </Link>
          <button
            type="button"
            onClick={() => void signOut()}
            className="rounded-lg border border-slate-600 px-3 py-1.5"
          >
            Salir{email ? ` · ${email}` : ''}
          </button>
        </div>
      </div>

      <label className="mb-4 block text-sm">
        <span className="mb-1 block text-slate-300">Negocio</span>
        <select
          className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2"
          value={comercioId}
          onChange={(e) => setComercioId(e.target.value)}
        >
          {shops.map((s) => (
            <option key={s.id} value={s.id}>
              {s.nombre} ({s.role})
            </option>
          ))}
        </select>
      </label>

      {error ? (
        <p className="mb-3 text-sm text-red-300" role="alert">
          {error}
        </p>
      ) : null}
      {status ? (
        <p className="mb-3 text-sm text-emerald-300" role="status">
          {status}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-slate-400">Cargando…</p>
      ) : appointments.length === 0 ? (
        <p className="text-sm text-slate-400">No hay solicitudes todavía.</p>
      ) : (
        <ul className="space-y-4">
          {appointments.map((a) => (
            <li
              key={a.id}
              className="rounded-xl border border-slate-700 bg-slate-900/70 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-white">{a.serviceName}</p>
                  <p className="text-sm text-slate-300">
                    {a.customerName}
                    {a.customerPhone ? ` · ${a.customerPhone}` : ''}
                  </p>
                  <p className="text-sm text-slate-400">
                    Preferencia: {fmt(a.preferredStartAt)}
                  </p>
                  {a.proposedStartAt ? (
                    <p className="text-sm text-amber-200">
                      Propuesta: {fmt(a.proposedStartAt)}
                    </p>
                  ) : null}
                </div>
                <span className="rounded bg-slate-800 px-2 py-1 text-xs uppercase text-slate-200">
                  {a.status}
                </span>
              </div>

              {a.status === 'pending' || a.status === 'reschedule_proposed' ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold"
                    onClick={() => void decide(a.id, 'confirm')}
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    className="rounded-lg border border-slate-500 px-3 py-1.5 text-sm"
                    onClick={() => void decide(a.id, 'reject')}
                  >
                    Rechazar
                  </button>
                  <button
                    type="button"
                    className="rounded-lg border border-slate-500 px-3 py-1.5 text-sm"
                    onClick={() => setProposeFor(a.id)}
                  >
                    Proponer otro horario
                  </button>
                </div>
              ) : null}

              {proposeFor === a.id ? (
                <div className="mt-3 space-y-2 rounded-lg border border-slate-700 p-3">
                  <label className="block text-xs text-slate-300">
                    Nuevo horario (ISO o datetime-local)
                    <input
                      type="datetime-local"
                      className="mt-1 w-full rounded border border-slate-600 bg-slate-950 px-2 py-1.5 text-sm"
                      onChange={(e) => {
                        const v = e.target.value;
                        if (!v) {
                          setProposeIso('');
                          return;
                        }
                        setProposeIso(new Date(v).toISOString());
                      }}
                    />
                  </label>
                  <label className="block text-xs text-slate-300">
                    Nota (opcional)
                    <input
                      className="mt-1 w-full rounded border border-slate-600 bg-slate-950 px-2 py-1.5 text-sm"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-sm font-semibold"
                    onClick={() => void decide(a.id, 'propose_reschedule')}
                  >
                    Enviar propuesta
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {notifications.length > 0 ? (
        <section className="mt-8">
          <h2 className="text-lg font-medium text-white">
            Notificaciones sim
          </h2>
          <ul className="mt-3 space-y-2 text-sm text-slate-300">
            {notifications.slice(0, 8).map((n) => (
              <li
                key={n.id}
                className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
              >
                <span className="text-xs text-slate-500">
                  {n.channel} · {n.eventType} · {fmt(n.createdAt)}
                </span>
                <p className="mt-1">{n.body}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
