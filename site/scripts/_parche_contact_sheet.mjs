import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';

const dir = 'C:/Users/bryan/Documents/projects/kosmenu_app/site/scripts/_parche_imgs/cells';
const files = fs.readdirSync(dir).filter((f) => f.endsWith('_p.jpg')).sort();
const size = 140;
const cols = 6;
const rows = Math.ceil(files.length / cols);
const composites = [];

for (let i = 0; i < files.length; i++) {
  const r = Math.floor(i / cols);
  const c = i % cols;
  const buf = await sharp(path.join(dir, files[i]))
    .resize(size, size, { fit: 'cover' })
    .jpeg()
    .toBuffer();
  const label = files[i].replace('_p.jpg', '');
  const svg = Buffer.from(
    `<svg width="${size}" height="22"><rect width="100%" height="100%" fill="#111"/><text x="4" y="15" font-size="10" fill="#fff" font-family="Arial">${label}</text></svg>`,
  );
  const labeled = await sharp({
    create: { width: size, height: size + 22, channels: 3, background: '#111' },
  })
    .composite([
      { input: buf, top: 0, left: 0 },
      { input: svg, top: size, left: 0 },
    ])
    .jpeg()
    .toBuffer();
  composites.push({ input: labeled, top: r * (size + 22), left: c * size });
}

await sharp({
  create: {
    width: cols * size,
    height: rows * (size + 22),
    channels: 3,
    background: '#000',
  },
})
  .composite(composites)
  .jpeg({ quality: 75 })
  .toFile(path.join(dir, '../contact_sheet.jpg'));

console.log('contact sheet', files.length, 'cells');
