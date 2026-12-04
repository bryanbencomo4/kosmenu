'use client';

/** Vercel rejects request bodies above ~4.5 MB; stay well under it. */
export const MENU_UPLOAD_MAX_BYTES = 3_800_000;

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch {
      /* some camera formats only decode through <img> */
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

async function encode(source: ImageBitmap | HTMLImageElement, maxEdge: number, quality: number): Promise<Blob> {
  const w0 = 'naturalWidth' in source ? source.naturalWidth || source.width : source.width;
  const h0 = 'naturalHeight' in source ? source.naturalHeight || source.height : source.height;
  const scale = Math.min(1, maxEdge / Math.max(w0, h0));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w0 * scale));
  canvas.height = Math.max(1, Math.round(h0 * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas_failed');
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('encode_failed');
  return blob;
}

/**
 * Menu photos need legible prices: keep a large edge, re-encode to JPEG (HEIC, huge camera
 * shots) and step quality/size down only until it fits the upload limit. PDFs pass through.
 */
export async function prepareMenuPhoto(file: File): Promise<File> {
  if (file.type === 'application/pdf') {
    if (file.size > MENU_UPLOAD_MAX_BYTES) throw new Error('Ese PDF es muy pesado. Mándame una foto de la carta 📷');
    return file;
  }
  let decoded: ImageBitmap | HTMLImageElement;
  try {
    decoded = await decode(file);
  } catch {
    if (file.type.startsWith('image/') && file.size <= MENU_UPLOAD_MAX_BYTES) return file;
    throw new Error('No pude abrir esa foto. Prueba con otra (JPG o PNG).');
  }
  try {
    let edge = 2400;
    let quality = 0.86;
    let out = await encode(decoded, edge, quality);
    while (out.size > MENU_UPLOAD_MAX_BYTES && quality > 0.6) {
      quality -= 0.1;
      out = await encode(decoded, edge, quality);
    }
    while (out.size > MENU_UPLOAD_MAX_BYTES && edge > 1200) {
      edge = Math.round(edge * 0.8);
      out = await encode(decoded, edge, quality);
    }
    if (out.size > MENU_UPLOAD_MAX_BYTES) throw new Error('Esa foto es muy pesada. Prueba con otra.');
    return new File([out], 'carta.jpg', { type: 'image/jpeg', lastModified: Date.now() });
  } finally {
    if (typeof ImageBitmap !== 'undefined' && decoded instanceof ImageBitmap) decoded.close();
  }
}
