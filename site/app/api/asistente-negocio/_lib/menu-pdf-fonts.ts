/**
 * Register brand fonts once for @react-pdf/renderer (server-only).
 */
import path from 'node:path';

import { Font } from '@react-pdf/renderer';

let registered = false;

export function ensureMenuPdfFonts(): void {
  if (registered) return;
  const dir = path.join(
    process.cwd(),
    'node_modules',
    '@fontsource',
    'dm-sans',
    'files',
  );
  Font.register({
    family: 'DMSans',
    fonts: [
      {
        src: path.join(dir, 'dm-sans-latin-400-normal.woff'),
        fontWeight: 400,
      },
      {
        src: path.join(dir, 'dm-sans-latin-700-normal.woff'),
        fontWeight: 700,
      },
    ],
  });
  registered = true;
}
