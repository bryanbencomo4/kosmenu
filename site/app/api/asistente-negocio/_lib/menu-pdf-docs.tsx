/**
 * Declarative PDF layouts for menu print-kit + carta.
 * Server-only; rendered via @react-pdf/renderer renderToBuffer.
 * Styles are built at render time (not module load) so the Helvetica fallback
 * always matches the font family returned by ensureMenuPdfFonts().
 */
import React from 'react';
import {
  Document,
  Page,
  Text,
  View,
  Image,
  StyleSheet,
} from '@react-pdf/renderer';

import { ensureMenuPdfFonts, type MenuPdfFontFamily } from './menu-pdf-fonts';

const colors = {
  ink: '#141414',
  muted: '#5a5a5a',
  soft: '#8a8a8a',
  link: '#1f4b99',
  line: '#e8e8e8',
  soldOut: '#8c8c8c',
  accent: '#e85d04',
  band: '#fff7f0',
};

function menuPdfStyles(fontFamily: MenuPdfFontFamily) {
  /** Helvetica has no numeric weights; use Helvetica-Bold instead of fontWeight 700. */
  const bold =
    fontFamily === 'DMSans'
      ? ({ fontFamily: 'DMSans', fontWeight: 700 } as const)
      : ({ fontFamily: 'Helvetica-Bold' } as const);

  return StyleSheet.create({
    page: {
      paddingTop: 44,
      paddingBottom: 48,
      paddingHorizontal: 42,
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
    eyebrow: {
      fontSize: 10,
      color: colors.muted,
      marginBottom: 6,
      letterSpacing: 0.4,
    },
    title: {
      fontSize: 24,
      ...bold,
      marginBottom: 6,
    },
    subtitle: {
      fontSize: 10,
      color: colors.muted,
      marginBottom: 4,
    },
    link: {
      fontSize: 9,
      color: colors.link,
      marginBottom: 2,
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      marginBottom: 20,
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    },
    headerText: {
      flexGrow: 1,
      paddingRight: 16,
    },
    logo: {
      width: 68,
      height: 68,
      objectFit: 'contain',
    },
    qrBand: {
      marginTop: 28,
      paddingVertical: 28,
      paddingHorizontal: 20,
      backgroundColor: colors.band,
      borderRadius: 8,
      alignItems: 'center',
    },
    qr: {
      width: 268,
      height: 268,
    },
    qrCaption: {
      marginTop: 16,
      fontSize: 12,
      color: colors.muted,
    },
    footer: {
      position: 'absolute',
      bottom: 26,
      left: 42,
      right: 42,
      flexDirection: 'row',
      justifyContent: 'space-between',
      fontSize: 8,
      color: colors.soft,
    },
    category: {
      marginTop: 16,
      marginBottom: 6,
      fontSize: 11,
      ...bold,
      textTransform: 'uppercase',
      letterSpacing: 0.8,
      color: colors.ink,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
      paddingBottom: 4,
    },
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      paddingVertical: 4,
    },
    productName: {
      flexGrow: 1,
      flexShrink: 1,
      paddingRight: 12,
      fontSize: 10,
      lineHeight: 1.35,
    },
    productNameSoldOut: {
      flexGrow: 1,
      flexShrink: 1,
      paddingRight: 12,
      fontSize: 10,
      lineHeight: 1.35,
      color: colors.soldOut,
    },
    price: {
      fontSize: 10,
      ...bold,
      width: 92,
      textAlign: 'right',
    },
    note: {
      marginTop: 16,
      fontSize: 8,
      color: colors.soft,
      lineHeight: 1.4,
    },
  });
}

export type CartaProductLine = {
  name: string;
  priceLabel: string;
  available: boolean;
  category: string;
};

function PageChrome(props: { styles: ReturnType<typeof menuPdfStyles>; plainUrl?: string }) {
  const { styles } = props;
  return (
    <>
      <View style={styles.accentBar} fixed />
      <View style={styles.footer} fixed>
        <Text>{props.plainUrl || 'elmenuxfa.com'}</Text>
        <Text
          render={({ pageNumber, totalPages }) =>
            `${pageNumber} / ${totalPages}`
          }
        />
      </View>
    </>
  );
}

export function MenuPrintKitDocument(props: {
  businessName: string;
  menuUrl: string;
  plainUrl: string;
  qrDataUri: string;
  logoDataUri?: string | null;
}) {
  const styles = menuPdfStyles(ensureMenuPdfFonts());
  return (
    <Document title={`${props.businessName} · QR`} author="elmenuxfa">
      <Page size="A4" style={styles.page}>
        <PageChrome styles={styles} plainUrl={props.plainUrl} />
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
            <Text style={styles.eyebrow}>MENÚ DIGITAL · ELMENUXFA</Text>
            <Text style={styles.title}>{props.businessName || 'Tu negocio'}</Text>
            <Text style={styles.subtitle}>Escanea para ver el menú</Text>
            <Text style={styles.link}>{props.menuUrl}</Text>
          </View>
          {props.logoDataUri ? (
            // eslint-disable-next-line jsx-a11y/alt-text
            <Image src={props.logoDataUri} style={styles.logo} />
          ) : null}
        </View>

        <View style={styles.qrBand}>
          {/* eslint-disable-next-line jsx-a11y/alt-text */}
          <Image src={props.qrDataUri} style={styles.qr} />
          <Text style={styles.qrCaption}>Escanea para ver el menú</Text>
          <Text style={styles.link}>{props.menuUrl}</Text>
        </View>
      </Page>
    </Document>
  );
}

export function MenuCartaDocument(props: {
  businessName: string;
  currency: string;
  menuUrl: string;
  plainUrl: string;
  products: CartaProductLine[];
}) {
  const styles = menuPdfStyles(ensureMenuPdfFonts());
  const byCat = new Map<string, CartaProductLine[]>();
  for (const p of props.products.slice(0, 250)) {
    const cat = (p.category || 'Otros').trim() || 'Otros';
    const list = byCat.get(cat) || [];
    list.push(p);
    byCat.set(cat, list);
  }

  return (
    <Document title={`${props.businessName} · Carta`} author="elmenuxfa">
      <Page size="A4" style={styles.page} wrap>
        <PageChrome styles={styles} plainUrl={props.plainUrl} />
        <Text style={styles.eyebrow}>CARTA / MENÚ · ELMENUXFA</Text>
        <Text style={styles.title}>{props.businessName || 'Menú'}</Text>
        <Text style={styles.subtitle}>
          Moneda: {props.currency || '—'} · Precios “desde” (configuración mínima)
        </Text>
        <Text style={styles.link}>{props.plainUrl}</Text>

        {byCat.size === 0 ? (
          <Text style={{ marginTop: 16 }}>No hay productos disponibles para listar.</Text>
        ) : (
          Array.from(byCat.entries()).map(([cat, items]) => (
            <View key={cat}>
              <Text style={styles.category} minPresenceAhead={48}>
                {cat}
              </Text>
              {items.map((item, idx) => (
                <View
                  key={`${cat}-${idx}-${item.name}`}
                  style={styles.row}
                  wrap={false}
                >
                  <Text
                    style={
                      item.available ? styles.productName : styles.productNameSoldOut
                    }
                  >
                    {item.name}
                    {item.available ? '' : ' (agotado)'}
                  </Text>
                  <Text style={styles.price}>{item.priceLabel}</Text>
                </View>
              ))}
            </View>
          ))
        )}

        <Text style={styles.note}>QR del menú: {props.menuUrl}</Text>
        <Text style={styles.note}>
          Los precios pueden variar con tamaños/extras; el menú digital confirma.
        </Text>
      </Page>
    </Document>
  );
}
