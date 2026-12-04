/**
 * Declarative PDF layouts for menu print-kit + carta.
 * Server-only; rendered via @react-pdf/renderer renderToBuffer.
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

const colors = {
  ink: '#1a1a1a',
  muted: '#5c5c5c',
  soft: '#8a8a8a',
  link: '#2a2a8a',
  line: '#e5e5e5',
  soldOut: '#8c8c8c',
};

const styles = StyleSheet.create({
  page: {
    paddingTop: 40,
    paddingBottom: 40,
    paddingHorizontal: 40,
    fontFamily: 'Helvetica',
    fontSize: 10,
    color: colors.ink,
  },
  eyebrow: {
    fontSize: 11,
    color: colors.muted,
    marginBottom: 6,
  },
  title: {
    fontSize: 22,
    fontFamily: 'Helvetica-Bold',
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
    marginBottom: 18,
  },
  headerText: {
    flexGrow: 1,
    paddingRight: 16,
  },
  logo: {
    width: 64,
    height: 64,
    objectFit: 'contain',
  },
  qrWrap: {
    marginTop: 36,
    alignItems: 'center',
  },
  qr: {
    width: 260,
    height: 260,
  },
  qrCaption: {
    marginTop: 16,
    fontSize: 12,
    color: colors.muted,
  },
  footer: {
    position: 'absolute',
    bottom: 28,
    left: 40,
    right: 40,
    fontSize: 8,
    color: colors.soft,
  },
  category: {
    marginTop: 14,
    marginBottom: 6,
    fontSize: 12,
    fontFamily: 'Helvetica-Bold',
    textTransform: 'uppercase',
    color: colors.ink,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    paddingBottom: 4,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: 3,
  },
  productName: {
    flexGrow: 1,
    flexShrink: 1,
    paddingRight: 12,
    fontSize: 10,
  },
  productNameSoldOut: {
    flexGrow: 1,
    flexShrink: 1,
    paddingRight: 12,
    fontSize: 10,
    color: colors.soldOut,
  },
  price: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    width: 90,
    textAlign: 'right',
  },
  note: {
    marginTop: 18,
    fontSize: 8,
    color: colors.soft,
  },
});

export type CartaProductLine = {
  name: string;
  priceLabel: string;
  available: boolean;
  category: string;
};

export function MenuPrintKitDocument(props: {
  businessName: string;
  menuUrl: string;
  plainUrl: string;
  qrDataUri: string;
  logoDataUri?: string | null;
}) {
  return (
    <Document title={`${props.businessName} · QR`} author="elmenuxfa">
      <Page size="A4" style={styles.page}>
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
            <Text style={styles.eyebrow}>Menú digital · elmenuxfa</Text>
            <Text style={styles.title}>{props.businessName || 'Tu negocio'}</Text>
            <Text style={styles.subtitle}>Escanea para ver el menú</Text>
            <Text style={styles.link}>{props.menuUrl}</Text>
          </View>
          {props.logoDataUri ? (
            // eslint-disable-next-line jsx-a11y/alt-text
            <Image src={props.logoDataUri} style={styles.logo} />
          ) : null}
        </View>

        <View style={styles.qrWrap}>
          {/* eslint-disable-next-line jsx-a11y/alt-text */}
          <Image src={props.qrDataUri} style={styles.qr} />
          <Text style={styles.qrCaption}>Escanea para ver el menú</Text>
          <Text style={styles.link}>{props.menuUrl}</Text>
        </View>

        <Text style={styles.footer}>También: {props.plainUrl}</Text>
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
        <Text style={styles.eyebrow}>Carta / menú · elmenuxfa</Text>
        <Text style={styles.title}>{props.businessName || 'Menú'}</Text>
        <Text style={styles.subtitle}>
          Moneda: {props.currency || '—'} · Precios “desde” (mín. válido)
        </Text>
        <Text style={styles.link}>{props.plainUrl}</Text>

        {byCat.size === 0 ? (
          <Text style={{ marginTop: 16 }}>No hay productos disponibles para listar.</Text>
        ) : (
          Array.from(byCat.entries()).map(([cat, items]) => (
            <View key={cat}>
              <Text style={styles.category} minPresenceAhead={40}>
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
