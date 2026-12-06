'use client';

/** Stay under Vercel body limits; camera shots are often huge. */
export const PRODUCT_UPLOAD_MAX_BYTES = 3_800_000;

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch {
      /* HEIC / some camera formats only decode through <img> */
    }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('decode_failed'));
    };
    img.src = url;
  });
}

async function encode(
  source: ImageBitmap | HTMLImageElement,
  maxEdge: number,
  quality: number,
): Promise<Blob> {
  const w0 = 'naturalWidth' in source ? source.naturalWidth || source.width : source.width;
  const h0 = 'naturalHeight' in source ? source.naturalHeight || source.height : source.height;
  const scale = Math.min(1, maxEdge / Math.max(w0 || 1, h0 || 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((w0 || 1) * scale));
  canvas.height = Math.max(1, Math.round((h0 || 1) * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas_failed');
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality),
  );
  if (!blob) throw new Error('encode_failed');
  return blob;
}

/**
 * Gallery OK / camera fail: phone cameras often send HEIC, empty MIME, or multi‑MB JPEGs.
 * Re-encode to JPEG so `/upload` always gets a normal image/*.
 */
export async function prepareProductPhoto(file: File): Promise<File> {
  const name = (file.name || 'foto.jpg').toLowerCase();
  const type = (file.type || '').toLowerCase();
  const alreadyJpeg =
    (type === 'image/jpeg' || type === 'image/jpg' || type === 'image/png') &&
    file.size <= PRODUCT_UPLOAD_MAX_BYTES &&
    file.size > 0;
  // Still re-encode camera blobs: empty type, image/heic, octet-stream, or huge files.
  const looksCamera =
    !type ||
    type === 'application/octet-stream' ||
    type.includes('heic') ||
    type.includes('heif') ||
    type.includes('webp') ||
    /\.(heic|heif|dng)$/i.test(name) ||
    file.size > PRODUCT_UPLOAD_MAX_BYTES;

  if (alreadyJpeg && !looksCamera) return file;

  let decoded: ImageBitmap | HTMLImageElement;
  try {
    decoded = await decode(file);
  } catch {
    if (type.startsWith('image/') && file.size <= PRODUCT_UPLOAD_MAX_BYTES && file.size > 32) {
      return file;
    }
    throw new Error('No pude abrir esa foto. Prueba otra vez o usa la galería (JPG/PNG).');
  }
  try {
    let edge = 1800;
    let quality = 0.85;
    let out = await encode(decoded, edge, quality);
    while (out.size > PRODUCT_UPLOAD_MAX_BYTES && quality > 0.55) {
      quality -= 0.1;
      out = await encode(decoded, edge, quality);
    }
    while (out.size > PRODUCT_UPLOAD_MAX_BYTES && edge > 900) {
      edge = Math.round(edge * 0.75);
      out = await encode(decoded, edge, quality);
    }
    if (out.size > PRODUCT_UPLOAD_MAX_BYTES) {
      throw new Error('Esa foto es muy pesada. Prueba otra o baja la resolución de la cámara.');
    }
    return new File([out], 'producto.jpg', { type: 'image/jpeg', lastModified: Date.now() });
  } finally {
    if (typeof ImageBitmap !== 'undefined' && decoded instanceof ImageBitmap) decoded.close();
  }
}
