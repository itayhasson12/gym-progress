// Shrinks a picked photo before it's stored: iPhone photos are 12–48 MP and
// several MB each, far more than a progress photo needs.

export const PHOTO_MAX_EDGE = 1600;
export const PHOTO_QUALITY = 0.8;
export const THUMB_MAX_EDGE = 480;
export const THUMB_QUALITY = 0.7;

export interface ResizedPhoto {
  blob: Blob;
  thumb: Blob;
}

/**
 * The photo as a JPEG of at most 1600px on its long edge, plus a thumbnail.
 * The browser applies the EXIF rotation when it decodes the image, so the
 * result is upright and needs no EXIF of its own.
 */
export async function resizePhoto(file: Blob): Promise<ResizedPhoto> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new Error("Couldn't read this image. Try a JPEG or a photo from the library.");
    }
    const full = draw(img, PHOTO_MAX_EDGE);
    const blob = await toJpeg(full, PHOTO_QUALITY);
    const thumbCanvas = draw(full, THUMB_MAX_EDGE);
    const thumb = await toJpeg(thumbCanvas, THUMB_QUALITY);
    // iOS caps total canvas memory; give it back right away.
    full.width = full.height = 0;
    thumbCanvas.width = thumbCanvas.height = 0;
    return { blob, thumb };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function draw(source: HTMLImageElement | HTMLCanvasElement, maxEdge: number): HTMLCanvasElement {
  const width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Not enough memory to process this photo.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Not enough memory to process this photo.'))),
      'image/jpeg',
      quality,
    ),
  );
}
