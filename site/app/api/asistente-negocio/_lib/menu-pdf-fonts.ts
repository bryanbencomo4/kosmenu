/**
 * Register brand fonts once for @react-pdf/renderer (server-only).
 * Falls back to Helvetica when DM Sans files are missing (common on cold Vercel traces).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Font } from '@react-pdf/renderer';

export type MenuPdfFontFamily = 'DMSans' | 'Helvetica';

let registered = false;
let family: MenuPdfFontFamily = 'Helvetica';

function fontFileRoots(): string[] {
  const roots: string[] = [];
  const push = (dir: string) => {
    if (dir && !roots.includes(dir)) roots.push(dir);
  };
  push(path.join(process.cwd(), 'node_modules', '@fontsource', 'dm-sans', 'files'));
  // Monorepo / wrong cwd: repoRoot/site/node_modules/...
  push(path.join(process.cwd(), 'site', 'node_modules', '@fontsource', 'dm-sans', 'files'));
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    push(path.resolve(here, '../../../../node_modules/@fontsource/dm-sans/files'));
    push(path.resolve(here, '../../../../../node_modules/@fontsource/dm-sans/files'));
  } catch {
    /* import.meta.url unavailable in some CJS bundles */
  }
  return roots;
}

function resolveDmSansPair(): { regular: string; bold: string } | null {
  for (const root of fontFileRoots()) {
    const regular = path.join(root, 'dm-sans-latin-400-normal.woff');
    const bold = path.join(root, 'dm-sans-latin-700-normal.woff');
    if (fs.existsSync(regular) && fs.existsSync(bold)) {
      return { regular, bold };
    }
  }
  return null;
}

/** Returns the font family that documents should use. */
export function ensureMenuPdfFonts(): MenuPdfFontFamily {
  if (registered) return family;

  const pair = resolveDmSansPair();
  if (!pair) {
    registered = true;
    family = 'Helvetica';
    return family;
  }

  try {
    Font.register({
      family: 'DMSans',
      fonts: [
        { src: pair.regular, fontWeight: 400 },
        { src: pair.bold, fontWeight: 700 },
      ],
    });
    family = 'DMSans';
  } catch {
    family = 'Helvetica';
  }
  registered = true;
  return family;
}

/** Test helper — reset registration between cases. */
export function __resetMenuPdfFontsForTests(): void {
  registered = false;
  family = 'Helvetica';
}
