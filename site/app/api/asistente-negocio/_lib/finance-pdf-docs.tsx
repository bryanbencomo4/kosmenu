/**
 * Finance / analytics PDF for the business assistant.
 * Server-only; rendered via @react-pdf/renderer.
 */
import React from 'react';
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';

import { ensureMenuPdfFonts, type MenuPdfFontFamily } from './menu-pdf-fonts';

const colors = {
  ink: '#141414',
  muted: '#5a5a5a',
  line: '#e8e8e8',
  accent: '#e85d04',
  band: '#fff7f0',
};

function pageStyles(fontFamily: MenuPdfFontFamily) {
  return StyleSheet.create({
    page: {
      paddingTop: 40,
      paddingBottom: 44,
      paddingHorizontal: 40,
      fontFamily,
      fontSize: 10,
      color: colors.ink,
    },
    accentBar: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      height: 6,
      backgroundColor: colors.accent,
    },
    eyebrow: { fontSize: 10, color: colors.muted, marginBottom: 6, letterSpacing: 0.4 },
    title: { fontSize: 22, fontWeight: 700, marginBottom: 4 },
    subtitle: { fontSize: 10, color: colors.muted, marginBottom: 16 },
    section: { marginTop: 14, marginBottom: 4 },
    sectionTitle: { fontSize: 12, fontWeight: 700, marginBottom: 8 },
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    },
    label: { color: colors.muted, fontSize: 10 },
    value: { fontSize: 11, fontWeight: 700 },
    band: {
      backgroundColor: colors.band,
      padding: 10,
      borderRadius: 4,
      marginTop: 8,
    },
    tip: { fontSize: 9, color: colors.muted, marginTop: 10 },
    footer: {
      position: 'absolute',
      bottom: 24,
      left: 40,
      right: 40,
      fontSize: 8,
      color: colors.muted,
    },
  });
}

export type FinancePdfInput = {
  businessName: string;
  currency: string;
  periodDays: number;
  periodLabel: string;
  generatedAtLabel: string;
  current: { orders: number; sales: number; avgTicket: number | null };
  previous: { orders: number; sales: number; avgTicket: number | null } | null;
  pctSales: number | null;
  pctOrders: number | null;
  topProducts: Array<{ name: string; quantity: number }>;
  peakHours: Array<{ hour: number; orders: number }>;
};

function money(amount: number | null, currency: string): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  const rounded = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  return `${rounded} ${currency}`;
}

function pct(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(1)}%`;
}

function hourLabel(h: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:00–${pad((h + 1) % 24)}:00`;
}

export function FinanceReportDocument(props: FinancePdfInput) {
  const cur = props.currency || 'USD';
  const styles = pageStyles(ensureMenuPdfFonts());
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.accentBar} />
        <Text style={styles.eyebrow}>elmenuxfa · reporte de finanzas</Text>
        <Text style={styles.title}>{props.businessName}</Text>
        <Text style={styles.subtitle}>
          {props.periodLabel} · generado {props.generatedAtLabel} (Caracas)
        </Text>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Resumen del periodo</Text>
          <View style={styles.band}>
            <View style={styles.row}>
              <Text style={styles.label}>Ventas</Text>
              <Text style={styles.value}>{money(props.current.sales, cur)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Pedidos</Text>
              <Text style={styles.value}>{String(props.current.orders)}</Text>
            </View>
            <View style={[styles.row, { borderBottomWidth: 0 }]}>
              <Text style={styles.label}>Ticket promedio</Text>
              <Text style={styles.value}>{money(props.current.avgTicket, cur)}</Text>
            </View>
          </View>
        </View>

        {props.previous ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Vs periodo anterior ({props.periodDays} días)</Text>
            <View style={styles.row}>
              <Text style={styles.label}>Ventas anteriores</Text>
              <Text style={styles.value}>{money(props.previous.sales, cur)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Pedidos anteriores</Text>
              <Text style={styles.value}>{String(props.previous.orders)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.label}>Cambio ventas</Text>
              <Text style={styles.value}>{pct(props.pctSales)}</Text>
            </View>
            <View style={[styles.row, { borderBottomWidth: 0 }]}>
              <Text style={styles.label}>Cambio pedidos</Text>
              <Text style={styles.value}>{pct(props.pctOrders)}</Text>
            </View>
          </View>
        ) : null}

        {props.topProducts.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Top productos</Text>
            {props.topProducts.slice(0, 8).map((p, i) => (
              <View key={`${p.name}-${i}`} style={styles.row}>
                <Text style={styles.label}>
                  {i + 1}. {p.name}
                </Text>
                <Text style={styles.value}>×{p.quantity}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {props.peakHours.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Horas pico</Text>
            {props.peakHours.slice(0, 5).map((h) => (
              <View key={h.hour} style={styles.row}>
                <Text style={styles.label}>{hourLabel(h.hour)}</Text>
                <Text style={styles.value}>
                  {h.orders} pedido{h.orders === 1 ? '' : 's'}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <Text style={styles.tip}>
          Agregados sin datos personales de clientes. Los totales excluyen pedidos cancelados.
        </Text>
        <Text style={styles.footer}>elmenuxfa.com · solo para el dueño del negocio</Text>
      </Page>
    </Document>
  );
}
