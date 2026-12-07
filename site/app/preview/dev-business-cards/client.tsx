'use client';

import { useState, type CSSProperties } from 'react';

import type { BusinessCard, BusinessCardAction } from '../../api/asistente-negocio/_lib/cards';
import { BusinessCardView } from '../../asistente-negocio/cards/BusinessCardView';
import { chatThemeVars, type ChatThemeMode } from '../../v/[id]/_components/chat/chat-theme';

const day = (key: string, label: string, open: boolean, ranges: Array<[string, string]> = []) => ({
  key,
  label,
  open,
  ranges: ranges.map(([start, end]) => ({ start, end })),
});

const SAMPLES: BusinessCard[] = [
  {
    type: 'product_form',
    mode: 'create',
    currency: 'USD',
    categories: [
      { id: 'k1', nombre: 'Pizzas' },
      { id: 'k2', nombre: 'Bebidas' },
    ],
    values: { nombre: 'QA Temporal', precio: 35, categoriaId: 'k1', descripcion: '', precioComparacion: null },
  },
  {
    type: 'hours',
    shopName: 'Pizzas El Trueno',
    enLinea: true,
    canEdit: true,
    hasSchedule: true,
    days: [
      day('monday', 'Lunes', true, [['10:00', '22:00']]),
      day('tuesday', 'Martes', true, [['10:00', '22:00']]),
      day('wednesday', 'Miércoles', true, [['10:00', '22:00']]),
      day('thursday', 'Jueves', true, [['10:00', '22:00']]),
      day('friday', 'Viernes', true, [['10:00', '23:00']]),
      day('saturday', 'Sábado', true, [['12:00', '15:00'], ['18:00', '23:30']]),
      day('sunday', 'Domingo', false),
    ],
    publicUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
  },
  {
    type: 'delivery',
    shopName: 'Pizzas El Trueno',
    canEdit: true,
    currency: 'USD',
    values: {
      enabled: true,
      pricingType: 'zones',
      fixedPrice: 0,
      distance: { basePrice: 1, includedKm: 2, extraPricePerKm: 0.5 },
      zones: [
        { name: 'Cerca', minDistance: 0, maxDistance: 3, price: 2 },
        { name: 'Media', minDistance: 3, maxDistance: 6, price: 3 },
        { name: 'Lejos', minDistance: 6, maxDistance: 12, price: 4.5 },
      ],
      minOrder: 5,
      freeDelivery: { enabled: true, minimumOrder: 40 },
    },
    areaZones: [],
    estimatedTimes: { preparationMinutes: 20, deliveryMinutes: 30 },
  },
  {
    type: 'order_detail',
    orderId: 'aaaabbbb-1111',
    code: '#K7X2',
    status: 'pendiente',
    statusLabel: 'pendiente',
    whenLabel: '07 dic, 11:00 a. m.',
    customerName: 'Ana Pérez',
    customerPhone: '+58 412 0000000',
    currency: 'USD',
    items: [
      { name: 'Campesina', quantity: 2, unitPrice: 6, lineTotal: 12, notes: 'sin cebolla' },
      { name: 'Refresco 1.5L', quantity: 1, unitPrice: 2.5, lineTotal: 2.5, notes: null },
    ],
    subtotal: 14.5,
    deliveryCost: 2,
    deliveryFeePending: false,
    total: 16.5,
    payment: { method: 'Pago móvil', reference: '123456', proofUrl: 'https://example.com/proof.jpg', cashPaidWith: null },
    delivery: { mode: 'delivery', address: 'Av. Principal 1, Caracas', reference: 'Casa azul', instructions: 'Tocar el timbre' },
    notes: null,
    whatsappManual: false,
    canManage: true,
    nextStatuses: [
      { status: 'confirmado', label: '✅ Confirmar' },
      { status: 'cancelado', label: '✖️ Cancelar' },
    ],
  },
  {
    type: 'promos',
    shopName: 'Pizzas El Trueno',
    categories: [
      { id: 'k1', nombre: 'Pizzas' },
      { id: 'k2', nombre: 'Bebidas' },
    ],
    products: [
      { id: 'p1', nombre: 'Campesina' },
      { id: 'p2', nombre: 'Refresco 1.5L' },
      { id: 'p3', nombre: 'Brownie' },
    ],
    rules: [
      {
        id: 'r1',
        name: 'Combo bebida',
        enabled: true,
        surfaceLabel: 'Antes de pagar',
        triggerLabel: 'Al pedir de Pizzas',
        conditions: ['Carritos desde 10 USD', 'Solo delivery'],
        targets: 2,
        validityLabel: 'Sin fecha de fin — activa hasta que la pauses',
      },
      {
        id: 'r2',
        name: 'Postre del día',
        enabled: false,
        surfaceLabel: 'En el carrito',
        triggerLabel: 'En cualquier pedido',
        conditions: [],
        targets: 0,
        validityLabel: 'Sin fecha de fin — activa hasta que la pauses',
      },
    ],
  },
  {
    type: 'kiosk',
    shopName: 'Pizzas El Trueno',
    logoUrl: null,
    canEdit: true,
    values: {
      verMenu: false,
      comerAqui: true,
      paraLlevar: true,
      delivery: true,
      catalogo: false,
      calificacion: true,
      ubicacion: true,
      redes: true,
      verMetodosPago: false,
    },
    publicUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
  },
  {
    type: 'staff',
    shopName: 'Pizzas El Trueno',
    roles: [
      { value: 'administrador', label: 'Administrador' },
      { value: 'caja', label: 'Caja' },
      { value: 'cocina', label: 'Cocina' },
      { value: 'marketing', label: 'Marketing' },
      { value: 'mesero', label: 'Mesero' },
    ],
    people: [
      { ref: 'owner', kind: 'owner', name: 'Dueño Prueba', email: 'dueno@tienda.com', roleLabel: 'Propietario', statusLabel: 'Activo', isYou: true, canRevoke: false },
      { ref: 'm:1', kind: 'member', name: 'Ana Pérez', email: 'ana@tienda.com', roleLabel: 'Caja', statusLabel: 'Activo', isYou: false, canRevoke: true },
      { ref: 'i:1', kind: 'invite', name: null, email: 'luis@correo.com', roleLabel: 'Cocina', statusLabel: 'Invitación pendiente', isYou: false, canRevoke: true },
    ],
  },
  {
    type: 'share',
    shopName: 'Pizzas El Trueno',
    plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
    qrUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
    qrImageUrl: null,
    pdfs: [
      { kind: 'carta', label: 'Carta en PDF', description: 'Categorías y precios, para imprimir o enviar.', status: 'ready', url: 'https://example.com/carta.pdf', fileName: 'carta.pdf' },
      { kind: 'kit', label: 'Kit QR (póster A4)', description: 'Póster con el QR para las mesas.', status: 'failed', url: null, fileName: 'qr.pdf' },
    ],
    productCount: 18,
  },
  {
    type: 'ai_credits',
    shopName: 'Pizzas El Trueno',
    balance: 3,
    used: 27,
    lowBalance: true,
    history: [
      { title: 'Portada de categoría con IA', detail: 'Generada desde el panel del negocio', amount: -1, isCredit: false, whenLabel: '06 dic, 10:00' },
      { title: 'Foto con IA · Campesina', detail: 'Generada desde el panel del negocio', amount: -1, isCredit: false, whenLabel: '05 dic, 10:00' },
      { title: 'Créditos de bienvenida', detail: 'Alta del negocio', amount: 30, isCredit: true, whenLabel: '01 nov, 10:00' },
    ],
    panelUrl: 'https://app.elmenuxfa.com',
  },
  {
    type: 'notifications',
    shopName: 'Pizzas El Trueno',
    devices: [{ label: 'Android', updatedLabel: '06 dic, 10:00' }],
    devicesKnown: true,
    panelUrl: 'https://app.elmenuxfa.com',
    panelHost: 'app.elmenuxfa.com',
  },
];

export function DevBusinessCardsClient() {
  const [theme, setTheme] = useState<ChatThemeMode>('light');
  const [last, setLast] = useState<string>('—');
  const vars = chatThemeVars(theme) as CSSProperties;

  return (
    <div style={vars} className="min-h-screen bg-[var(--chat-bg)] p-4 text-[var(--chat-text)]" data-chat-theme={theme}>
      <div className="mx-auto max-w-5xl">
        <div className="mb-3 flex items-center gap-3">
          <h1 className="text-lg font-semibold">Tarjetas del asistente (preview)</h1>
          <button
            type="button"
            className="rounded-full border border-[var(--chat-card-border)] px-3 py-1 text-xs"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
          >
            Tema: {theme}
          </button>
        </div>
        <pre className="mb-4 whitespace-pre-wrap rounded-lg bg-[var(--chat-card)] p-2 text-[11px]" data-last-action>
          Última acción: {last}
        </pre>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {SAMPLES.map((card) => (
            <div key={card.type} data-sample={card.type}>
              <BusinessCardView
                card={card}
                live
                busy={false}
                onText={(text) => setLast(`texto → ${text}`)}
                onAction={(label: string, action: BusinessCardAction) => setLast(`${label}\n${JSON.stringify(action, null, 2)}`)}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
