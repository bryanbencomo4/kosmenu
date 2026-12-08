'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import Link from 'next/link';

import {
  ASSISTANT_COMPONENT_KEYS,
  ASSISTANT_INSTRUCTIONS_MAX,
  ASSISTANT_WELCOME_MAX,
  buildDefaultSpaWelcome,
  type AssistantComponentKey,
  type AssistantOperationTemplate,
} from '../../api/chat/_lib/assistant-service-config';
import { usePanelSession } from '../_lib/usePanelSession';

type MetaComponent = {
  key: AssistantComponentKey;
  label: string;
  description: string;
};

type TemplateCatalogItem = {
  key: string;
  label: string;
  available: boolean;
  blurb: string;
};

type ConfigPayload = {
  ok: boolean;
  error?: string;
  comercioId?: string;
  comercioNombre?: string | null;
  comercioSlug?: string | null;
  canWrite?: boolean;
  migrationPending?: boolean;
  message?: string;
  rejected?: string[];
  config?: {
    template: AssistantOperationTemplate;
    instructions: string;
    welcomeMessage: string;
    components: AssistantComponentKey[];
  };
  meta?: {
    templates: AssistantOperationTemplate[];
    templateCatalog?: TemplateCatalogItem[];
    components: MetaComponent[];
    limits: { instructionsMax: number; welcomeMax: number };
    bookingsAvailable: false;
    whatsappAutomationConnected?: false;
    channelNote?: string;
  };
};

type ShopOption = { id: string; nombre: string; role: string };

function firstParam(
  value: string | string[] | undefined,
): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function AsistenteConfigInner({
  searchParamsPromise,
}: {
  searchParamsPromise?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token, ready, email, signOut } = usePanelSession();
  const [params, setParams] = useState<Record<
    string,
    string | string[] | undefined
  > | null>(null);
  const [shops, setShops] = useState<ShopOption[]>([]);
  const [comercioId, setComercioId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const [migrationPending, setMigrationPending] = useState(false);
  const [shopName, setShopName] = useState('');
  const [shopSlug, setShopSlug] = useState<string | null>(null);
  const [channelNote, setChannelNote] = useState(
    'Este builder configura el demo web del asistente del comercio. No conecta ni envía mensajes por WhatsApp real.',
  );
  const [templateCatalog, setTemplateCatalog] = useState<TemplateCatalogItem[]>(
    [],
  );
  const [template, setTemplate] =
    useState<AssistantOperationTemplate>('restaurant');
  const [instructions, setInstructions] = useState('');
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [components, setComponents] = useState<AssistantComponentKey[]>(
    ASSISTANT_COMPONENT_KEYS.filter((key) => key !== 'wa_web_invite'),
  );
  const [metaComponents, setMetaComponents] = useState<MetaComponent[]>([]);
  const [waSessionId, setWaSessionId] = useState('');
  const [waReceptorDigits, setWaReceptorDigits] = useState('');
  const [waBindingStatus, setWaBindingStatus] = useState<string | null>(null);
  const [waBindingSaving, setWaBindingSaving] = useState(false);
  const [waBindingPending, setWaBindingPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve(searchParamsPromise ?? {}).then((p) => {
      if (!cancelled) setParams(p);
    });
    return () => {
      cancelled = true;
    };
  }, [searchParamsPromise]);

  const queryComercioId = firstParam(params?.comercioId ?? undefined)?.trim() || '';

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
      ok?: boolean;
      comercios?: ShopOption[];
    } | null;
    const list = Array.isArray(data?.comercios) ? data!.comercios! : [];
    setShops(list);
    const preferred =
      list.find((s) => s.id === queryComercioId)?.id ||
      list.find((s) => s.id === comercioId)?.id ||
      list[0]?.id ||
      '';
    if (preferred && preferred !== comercioId) {
      setComercioId(preferred);
    }
  }, [authHeaders, comercioId, queryComercioId, token]);

  const loadWaBinding = useCallback(
    async (id: string) => {
      if (!token || !id) return;
      setWaBindingStatus(null);
      setWaBindingPending(false);
      try {
        const res = await fetch(
          `/api/panel/asistente-wa-session?comercioId=${encodeURIComponent(id)}`,
          { headers: authHeaders(), cache: 'no-store' },
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          migrationPending?: boolean;
          binding?: {
            wasenderSessionId?: string;
            receptorDigits?: string | null;
          } | null;
        } | null;
        if (!res.ok || !data?.ok) {
          if (
            data?.migrationPending ||
            data?.error === 'migration_pending' ||
            res.status === 503
          ) {
            setWaBindingPending(true);
          }
          setWaSessionId('');
          setWaReceptorDigits('');
          return;
        }
        setWaBindingPending(Boolean(data.migrationPending));
        setWaSessionId(data.binding?.wasenderSessionId || '');
        setWaReceptorDigits(data.binding?.receptorDigits || '');
      } catch {
        setWaSessionId('');
        setWaReceptorDigits('');
      }
    },
    [authHeaders, token],
  );

  const loadConfig = useCallback(
    async (id: string) => {
      if (!token || !id) return;
      setLoading(true);
      setError(null);
      setStatus(null);
      try {
        const res = await fetch(
          `/api/panel/asistente-config?comercioId=${encodeURIComponent(id)}`,
          { headers: authHeaders(), cache: 'no-store' },
        );
        const data = (await res.json()) as ConfigPayload;
        if (!res.ok || !data.ok || !data.config) {
          setError(data.error || 'No se pudo cargar la configuración.');
          return;
        }
        setCanWrite(Boolean(data.canWrite));
        setMigrationPending(Boolean(data.migrationPending));
        setShopName(data.comercioNombre || '');
        setShopSlug(
          typeof data.comercioSlug === 'string' && data.comercioSlug.trim()
            ? data.comercioSlug.trim()
            : null,
        );
        setTemplate(data.config.template || 'restaurant');
        setInstructions(data.config.instructions || '');
        setWelcomeMessage(data.config.welcomeMessage || '');
        setComponents(
          Array.isArray(data.config.components)
            ? data.config.components
            : ASSISTANT_COMPONENT_KEYS.filter((key) => key !== 'wa_web_invite'),
        );
        setMetaComponents(data.meta?.components || []);
        setTemplateCatalog(data.meta?.templateCatalog || []);
        if (data.meta?.channelNote) setChannelNote(data.meta.channelNote);
        await loadWaBinding(id);
      } catch {
        setError('No se pudo cargar la configuración.');
      } finally {
        setLoading(false);
      }
    },
    [authHeaders, loadWaBinding, token],
  );

  useEffect(() => {
    if (!ready || !token) return;
    void loadShops();
  }, [ready, token, loadShops]);

  useEffect(() => {
    if (!ready || !token || !comercioId) return;
    void loadConfig(comercioId);
  }, [ready, token, comercioId, loadConfig]);

  const previewWelcome = useMemo(() => {
    if (template === 'restaurant') {
      const name = shopName.trim() || 'nuestro restaurante';
      return `¡Hola! Bienvenido a ${name}.`;
    }
    if (welcomeMessage.trim()) return welcomeMessage.trim();
    return buildDefaultSpaWelcome(shopName || 'nuestro spa');
  }, [template, welcomeMessage, shopName]);

  const webDemoHref = useMemo(() => {
    if (!shopSlug || template !== 'spa') return null;
    return `/v/${encodeURIComponent(shopSlug)}/chat`;
  }, [shopSlug, template]);

  const toggleComponent = (key: AssistantComponentKey) => {
    setComponents((prev) => {
      if (prev.includes(key)) {
        if (prev.length <= 1) return prev;
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
  };

  const onSave = async () => {
    if (!token || !comercioId || !canWrite) return;
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const res = await fetch('/api/panel/asistente-config', {
        method: 'PUT',
        headers: {
          ...authHeaders(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          comercioId,
          template,
          instructions,
          welcomeMessage,
          components,
        }),
      });
      const data = (await res.json()) as ConfigPayload;
      if (!res.ok || !data.ok) {
        setError(
          data.message ||
            data.error ||
            'No se pudo guardar. Revisa permisos o la migración.',
        );
        return;
      }
      if (data.config) {
        setTemplate(data.config.template);
        setInstructions(data.config.instructions || '');
        setWelcomeMessage(data.config.welcomeMessage || '');
        setComponents(data.config.components || []);
      }
      setStatus(
        'Bot guardado. El demo web del comercio usará esta configuración (no es WhatsApp real).',
      );
    } catch {
      setError('No se pudo guardar la configuración.');
    } finally {
      setSaving(false);
    }
  };

  const onSaveWaBinding = async () => {
    if (!token || !comercioId || !canWrite) return;
    setWaBindingSaving(true);
    setWaBindingStatus(null);
    try {
      const res = await fetch('/api/panel/asistente-wa-session', {
        method: 'PUT',
        headers: {
          ...authHeaders(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          comercioId,
          wasenderSessionId: waSessionId.trim(),
          receptorDigits: waReceptorDigits.trim() || null,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        binding?: {
          wasenderSessionId?: string;
          receptorDigits?: string | null;
        };
      } | null;
      if (!res.ok || !data?.ok) {
        if (data?.error === 'migration_pending') setWaBindingPending(true);
        setWaBindingStatus(
          data?.error === 'binding_conflict'
            ? 'Esa sesión o receptor ya está asociado a otro comercio.'
            : data?.error === 'migration_pending'
              ? 'Migración de asociación WA pendiente (no aplicada en prod).'
              : 'No se pudo guardar la asociación WA.',
        );
        return;
      }
      setWaSessionId(data.binding?.wasenderSessionId || '');
      setWaReceptorDigits(data.binding?.receptorDigits || '');
      setWaBindingPending(false);
      setWaBindingStatus(
        'Asociación guardada (1:1 sesión Wasender → este comercio). No envía WhatsApp real.',
      );
    } catch {
      setWaBindingStatus('No se pudo guardar la asociación WA.');
    } finally {
      setWaBindingSaving(false);
    }
  };

  const onClearWaBinding = async () => {
    if (!token || !comercioId || !canWrite) return;
    setWaBindingSaving(true);
    setWaBindingStatus(null);
    try {
      const res = await fetch(
        `/api/panel/asistente-wa-session?comercioId=${encodeURIComponent(comercioId)}`,
        { method: 'DELETE', headers: authHeaders() },
      );
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        setWaBindingStatus('No se pudo quitar la asociación.');
        return;
      }
      setWaSessionId('');
      setWaReceptorDigits('');
      setWaBindingStatus('Asociación eliminada.');
    } catch {
      setWaBindingStatus('No se pudo quitar la asociación.');
    } finally {
      setWaBindingSaving(false);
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
            Builder de bot
          </p>
          <h1 className="text-2xl font-semibold text-white">
            Configura tu bot (sin código)
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Reutiliza tu catálogo y el asistente existente. Tú escribes las
            instrucciones; la plataforma aporta herramientas y seguridad.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Link
            href={`/panel/citas${comercioId ? `?comercioId=${encodeURIComponent(comercioId)}` : ''}`}
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
          >
            Citas
          </Link>
          <Link
            href={`/panel/conversaciones${comercioId ? `?comercioId=${encodeURIComponent(comercioId)}` : ''}`}
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
          >
            Conversaciones
          </Link>
          <button
            type="button"
            onClick={() => void signOut()}
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
          >
            Salir{email ? ` · ${email}` : ''}
          </button>
        </div>
      </div>

      <div className="mb-4 rounded-xl border border-sky-500/40 bg-sky-950/40 px-4 py-3 text-sm text-sky-100">
        <strong className="font-semibold">Demo web ≠ WhatsApp real.</strong>{' '}
        {channelNote} No hay envío automático ni bandeja de WhatsApp conectada
        desde este builder.
      </div>

      <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-3 text-sm text-amber-100">
        <strong className="font-semibold">Spa · citas:</strong> el cliente envía
        una <em>solicitud</em> desde el chat; el negocio confirma, rechaza o
        propone otro horario en{' '}
        <Link
          href={`/panel/citas${comercioId ? `?comercioId=${encodeURIComponent(comercioId)}` : ''}`}
          className="underline underline-offset-2"
        >
          Panel → Citas
        </Link>
        . Al cambiar estado se notifica al cliente (WhatsApp real solo allowlist;
        resto en sim). El bot no dice “confirmada” hasta que el spa confirme.
      </div>

      {migrationPending ? (
        <div className="mb-4 rounded-xl border border-violet-500/40 bg-violet-950/40 px-4 py-3 text-sm text-violet-100">
          La migración de columnas aún no está aplicada. Puedes editar la demo
          en UI; guardar fallará hasta aplicarla (no se aplica desde aquí).
        </div>
      ) : null}

      <label className="mb-6 block text-sm">
        <span className="mb-1 block text-slate-300">Negocio</span>
        <select
          className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2"
          value={comercioId}
          onChange={(e) => setComercioId(e.target.value)}
        >
          {shops.length === 0 ? (
            <option value="">Sin comercios</option>
          ) : (
            shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre} ({s.role})
              </option>
            ))
          )}
        </select>
      </label>

      {loading ? (
        <p className="text-sm text-slate-400">Cargando configuración…</p>
      ) : (
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-700 bg-slate-900/70 p-4">
            <h2 className="text-lg font-medium text-white">Plantilla</h2>
            <p className="mt-1 text-sm text-slate-400">
              Independiente del sector/categoría. Restaurante = camino actual.
              Spa = demo de este builder.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-600 px-3 py-2">
                <input
                  type="radio"
                  name="template"
                  checked={template === 'restaurant'}
                  onChange={() => setTemplate('restaurant')}
                  disabled={!canWrite}
                />
                Restaurante (default)
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-700/60 px-3 py-2">
                <input
                  type="radio"
                  name="template"
                  checked={template === 'spa'}
                  onChange={() => setTemplate('spa')}
                  disabled={!canWrite}
                />
                Spa
              </label>
            </div>
            {templateCatalog.filter((t) => !t.available).length > 0 ? (
              <ul className="mt-3 space-y-1 text-xs text-slate-500">
                {templateCatalog
                  .filter((t) => !t.available)
                  .map((t) => (
                    <li key={t.key}>
                      {t.label}: {t.blurb}
                    </li>
                  ))}
              </ul>
            ) : null}
          </section>

          <section
            className={`rounded-xl border border-slate-700 bg-slate-900/70 p-4 ${
              template === 'restaurant' ? 'opacity-60' : ''
            }`}
          >
            <h2 className="text-lg font-medium text-white">
              Bienvenida (demo web)
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Primer mensaje en{' '}
              <code className="text-slate-300">/v/…?chatbot=1</code>. Máx.{' '}
              {ASSISTANT_WELCOME_MAX}.
            </p>
            <textarea
              className="mt-3 min-h-[88px] w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm"
              value={welcomeMessage}
              maxLength={ASSISTANT_WELCOME_MAX}
              disabled={!canWrite || template === 'restaurant'}
              placeholder={buildDefaultSpaWelcome(shopName || 'nuestro spa')}
              onChange={(e) => setWelcomeMessage(e.target.value)}
            />
            <p className="mt-1 text-right text-xs text-slate-500">
              {welcomeMessage.length}/{ASSISTANT_WELCOME_MAX}
            </p>
          </section>

          <section
            className={`rounded-xl border border-slate-700 bg-slate-900/70 p-4 ${
              template === 'restaurant' ? 'opacity-60' : ''
            }`}
          >
            <h2 className="text-lg font-medium text-white">
              Instrucciones del negocio (prompt del bot)
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Tú defines el mensaje y el tono. La plataforma no inventa ni
              sustituye este texto: solo añade rieles de seguridad y
              herramientas. No puede forzar precios inventados ni saltarse
              componentes. Máx. {ASSISTANT_INSTRUCTIONS_MAX}.
            </p>
            <textarea
              className="mt-3 min-h-[140px] w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm"
              value={instructions}
              maxLength={ASSISTANT_INSTRUCTIONS_MAX}
              disabled={!canWrite || template === 'restaurant'}
              placeholder="Ej.: Somos un spa de masajes relajantes. Saluda con calma, ofrece el catálogo de servicios y, si quieren cita, pide día/hora preferidos y pásalos al WhatsApp del local para confirmar. No prometas descuentos."
              onChange={(e) => setInstructions(e.target.value)}
            />
            <p className="mt-1 text-right text-xs text-slate-500">
              {instructions.length}/{ASSISTANT_INSTRUCTIONS_MAX}
            </p>
          </section>

          <section
            className={`rounded-xl border border-slate-700 bg-slate-900/70 p-4 ${
              template === 'restaurant' ? 'opacity-60' : ''
            }`}
          >
            <h2 className="text-lg font-medium text-white">
              Componentes / bloques
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Solo capacidades reales del asistente. Desactivados no se exponen
              al modelo ni como atajos de UI. Al menos uno marcado.
            </p>
            <ul className="mt-3 space-y-2">
              {(metaComponents.length
                ? metaComponents
                : ASSISTANT_COMPONENT_KEYS.map((key) => ({
                    key,
                    label: key,
                    description: '',
                  }))
              ).map((item) => (
                <li key={item.key}>
                  <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-700 px-3 py-2 hover:bg-slate-800/60">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={components.includes(item.key)}
                      disabled={!canWrite || template === 'restaurant'}
                      onChange={() => toggleComponent(item.key)}
                    />
                    <span>
                      <span className="block font-medium text-slate-100">
                        {item.label}
                      </span>
                      {item.description ? (
                        <span className="block text-xs text-slate-400">
                          {item.description}
                        </span>
                      ) : null}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>

          {template === 'spa' ? (
            <section className="rounded-xl border border-slate-700 bg-slate-900/70 p-4">
              <h2 className="text-lg font-medium text-white">
                Asociación WhatsApp (sesión Wasender)
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                Obligatoria si activas «Invitar a web por WhatsApp». El comercio
                se resuelve solo con el <code className="text-slate-300">sessionId</code>{' '}
                del receptor / sesión WA (1:1). Nunca con el número del cliente.
                Apagado por defecto; no envía mensajes reales desde este panel.
              </p>
              {waBindingPending ? (
                <p className="mt-2 text-xs text-violet-200">
                  Tabla de asociaciones aún no aplicada en esta base. Puedes
                  editar; guardar fallará hasta la migración (no se aplica en
                  producción desde aquí).
                </p>
              ) : null}
              <label className="mt-3 block text-sm">
                <span className="mb-1 block text-slate-300">
                  Wasender sessionId
                </span>
                <input
                  className="w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm"
                  value={waSessionId}
                  disabled={!canWrite}
                  placeholder="Ej. sesión del número del negocio"
                  onChange={(e) => setWaSessionId(e.target.value)}
                />
              </label>
              <label className="mt-3 block text-sm">
                <span className="mb-1 block text-slate-300">
                  Dígitos del receptor (opcional)
                </span>
                <input
                  className="w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm"
                  value={waReceptorDigits}
                  disabled={!canWrite}
                  placeholder="Solo el WA del negocio, 10–15 dígitos"
                  onChange={(e) => setWaReceptorDigits(e.target.value)}
                />
              </label>
              {waBindingStatus ? (
                <p className="mt-2 text-xs text-slate-300">{waBindingStatus}</p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={
                    !canWrite || waBindingSaving || !waSessionId.trim()
                  }
                  onClick={() => void onSaveWaBinding()}
                  className="rounded-lg border border-slate-500 px-3 py-1.5 text-sm text-slate-100 disabled:opacity-50"
                >
                  {waBindingSaving ? 'Guardando…' : 'Guardar asociación'}
                </button>
                <button
                  type="button"
                  disabled={!canWrite || waBindingSaving}
                  onClick={() => void onClearWaBinding()}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-400 disabled:opacity-50"
                >
                  Quitar
                </button>
              </div>
            </section>
          ) : null}

          <section className="rounded-xl border border-emerald-800/50 bg-emerald-950/30 p-4">
            <h2 className="text-lg font-medium text-emerald-100">
              Vista previa (demo web)
            </h2>
            <p className="mt-1 text-sm text-emerald-200/80">
              Simulación de la burbuja de bienvenida y bloques activos. No es un
              mensaje de WhatsApp enviado.
            </p>
            <div className="mt-4 max-w-md rounded-2xl border border-slate-700 bg-[#0B141A] p-3 shadow-lg">
              <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
                <span>{shopName || 'Negocio'} · demo web</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-300">
                  no WhatsApp
                </span>
              </div>
              <div className="inline-block max-w-[90%] rounded-2xl rounded-tl-sm bg-[#202C33] px-3 py-2 text-sm text-slate-100">
                {previewWelcome}
              </div>
              {template === 'spa' && instructions.trim() ? (
                <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
                  Prompt del negocio (extracto):{' '}
                  {instructions.trim().slice(0, 140)}
                  {instructions.trim().length > 140 ? '…' : ''}
                </p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {template === 'spa' ? (
                  components.map((key) => {
                    const meta = metaComponents.find((m) => m.key === key);
                    return (
                      <span
                        key={key}
                        className="rounded-full border border-emerald-700/50 bg-emerald-900/40 px-2.5 py-1 text-xs text-emerald-100"
                      >
                        {meta?.label || key}
                      </span>
                    );
                  })
                ) : (
                  <span className="text-xs text-slate-400">
                    Modo restaurante: sin cambios al flujo actual.
                  </span>
                )}
              </div>
              <p className="mt-3 text-xs text-amber-200/90">
                Solicitud de cita ≠ reserva confirmada. Sin recordatorios
                automáticos.
              </p>
            </div>
            {webDemoHref ? (
              <p className="mt-3 text-sm">
                <a
                  href={webDemoHref}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-emerald-300 underline-offset-2 hover:underline"
                >
                  Abrir demo web del bot
                </a>
                <span className="text-slate-400">
                  {' '}
                  (requiere chatbot habilitado en ese comercio)
                </span>
              </p>
            ) : template === 'spa' ? (
              <p className="mt-3 text-xs text-slate-500">
                Cuando el comercio tenga slug público podrás abrir /v/…?chatbot=1
                aquí.
              </p>
            ) : null}
          </section>

          {error ? (
            <p className="text-sm text-red-300" role="alert">
              {error}
            </p>
          ) : null}
          {status ? (
            <p className="text-sm text-emerald-300" role="status">
              {status}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={!canWrite || saving || !comercioId}
              onClick={() => void onSave()}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Guardando…' : 'Guardar bot'}
            </button>
            {!canWrite ? (
              <p className="self-center text-xs text-slate-400">
                Solo el administrador del comercio puede guardar.
              </p>
            ) : null}
          </div>
        </div>
      )}
    </main>
  );
}

export function AsistenteConfigClient({
  searchParamsPromise,
}: {
  searchParamsPromise?: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense
      fallback={
        <main className="mx-auto max-w-3xl px-4 py-10 text-sm text-slate-300">
          Cargando…
        </main>
      }
    >
      <AsistenteConfigInner searchParamsPromise={searchParamsPromise} />
    </Suspense>
  );
}
