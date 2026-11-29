import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';

const dir = 'C:/Users/bryan/Documents/projects/kosmenu_app/site/scripts/_parche_imgs';
const outDir = path.join(dir, 'cells_clean');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const pages = ['raw_001.jpg', 'raw_002.jpg', 'raw_003.jpg', 'raw_004.jpg'].map((f) =>
  path.join(dir, f),
);

/** Find vertical overlap: how many px of `next` top match `prev` bottom. */
async function findOverlap(prevPath, nextPath, maxSearch = 900) {
  const prevMeta = await sharp(prevPath).metadata();
  const nextMeta = await sharp(nextPath).metadata();
  const w = Math.min(prevMeta.width, nextMeta.width);
  const sampleH = 48;
  const stripY = prevMeta.height - sampleH - 4;
  const { data: needle } = await sharp(prevPath)
    .extract({ left: 400, top: stripY, width: 800, height: sampleH })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let bestY = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  const searchMax = Math.min(maxSearch, nextMeta.height - sampleH - 1);
  for (let y = 0; y <= searchMax; y += 2) {
    const { data: hay } = await sharp(nextPath)
      .extract({ left: 400, top: y, width: 800, height: sampleH })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let sum = 0;
    for (let i = 0; i < needle.length; i += 3) {
      const d = needle[i] - hay[i];
      sum += d * d;
    }
    if (sum < bestScore) {
      bestScore = sum;
      bestY = y;
    }
  }
  // Overlap = how much of next is already in prev → crop next from bestY+sampleH? 
  // If needle (bottom of prev) matches at y in next, then next[0..y+sampleH] overlaps prev.
  // Normalize score per pixel; if too high, pages barely overlap.
  const perPix = bestScore / needle.length;
  const overlap = perPix > 4000 ? 0 : bestY + sampleH;
  console.log(
    path.basename(prevPath),
    '→',
    path.basename(nextPath),
    'matchY',
    bestY,
    'overlap~',
    overlap,
    'perPix',
    Math.round(perPix),
  );
  return overlap;
}

async function main() {
  const overlaps = [0];
  for (let i = 0; i < pages.length - 1; i++) {
    overlaps.push(await findOverlap(pages[i], pages[i + 1]));
  }

  // Build stitch: full page1, then page2 from overlap, etc.
  const metas = [];
  for (const p of pages) metas.push(await sharp(p).metadata());

  let totalH = metas[0].height;
  const parts = [{ input: pages[0], top: 0, left: 0 }];
  let cursor = metas[0].height;
  for (let i = 1; i < pages.length; i++) {
    const ov = Math.max(0, Math.min(overlaps[i], metas[i].height - 40));
    const remain = metas[i].height - ov;
    if (remain <= 20) {
      console.warn('skip almost fully overlapped', pages[i]);
      continue;
    }
    // Extract non-overlapping bottom of page i
    const tmp = path.join(dir, `_slice_${i}.jpg`);
    await sharp(pages[i])
      .extract({ left: 0, top: ov, width: metas[i].width, height: remain })
      .jpeg({ quality: 95 })
      .toFile(tmp);
    parts.push({ input: tmp, top: cursor, left: 0 });
    cursor += remain;
    totalH = cursor;
  }

  const stitchPath = path.join(dir, 'feed_stitched.jpg');
  await sharp({
    create: {
      width: metas[0].width,
      height: totalH,
      channels: 3,
      background: '#0c0f14',
    },
  })
    .composite(parts)
    .jpeg({ quality: 92 })
    .toFile(stitchPath);
  console.log('stitched', metas[0].width, 'x', totalH);

  // Grid params tuned on page1
  const LEFT = 492;
  const CELL = 309;
  const GAP = 4;
  const COLS = 3;
  const stride = CELL + GAP;
  const START_Y = 816;

  let n = 0;
  for (let y = START_Y, row = 0; y + CELL <= totalH; y += stride, row++) {
    for (let c = 0; c < COLS; c++) {
      const left = LEFT + c * stride + 2;
      const top = y + 2;
      const size = CELL - 4;
      const name = `r${String(row).padStart(2, '0')}_c${c}`;
      await sharp(stitchPath)
        .extract({ left, top, width: size, height: size })
        .jpeg({ quality: 92 })
        .toFile(path.join(outDir, `${name}.jpg`));
      await sharp(path.join(outDir, `${name}.jpg`))
        .resize(260)
        .jpeg({ quality: 72 })
        .toFile(path.join(outDir, `${name}_p.jpg`));
      n++;
    }
  }
  console.log('clean cells', n);

  // mini contact
  const files = fs.readdirSync(outDir).filter((f) => f.endsWith('_p.jpg')).sort();
  const size = 120;
  const cols = 6;
  const rows = Math.ceil(files.length / cols);
  const composites = [];
  for (let i = 0; i < files.length; i++) {
    const buf = await sharp(path.join(outDir, files[i]))
      .resize(size, size, { fit: 'cover' })
      .jpeg()
      .toBuffer();
    const label = files[i].replace('_p.jpg', '');
    const svg = Buffer.from(
      `<svg width="${size}" height="18"><rect width="100%" height="100%" fill="#111"/><text x="3" y="13" font-size="9" fill="#fff" font-family="Arial">${label}</text></svg>`,
    );
    const labeled = await sharp({
      create: { width: size, height: size + 18, channels: 3, background: '#111' },
    })
      .composite([
        { input: buf, top: 0, left: 0 },
        { input: svg, top: size, left: 0 },
      ])
      .jpeg()
      .toBuffer();
    composites.push({
      input: labeled,
      top: Math.floor(i / cols) * (size + 18),
      left: (i % cols) * size,
    });
  }
  await sharp({
    create: {
      width: cols * size,
      height: rows * (size + 18),
      channels: 3,
      background: '#000',
    },
  })
    .composite(composites)
    .jpeg({ quality: 70 })
    .toFile(path.join(dir, 'contact_clean.jpg'));
  console.log('wrote contact_clean.jpg');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
