/**
 * The album label sits on the bottom band of the cover art, so its contrast
 * depends on how bright that band is. White text on a white cover is 1:1 no
 * matter how thick the outline is, so the label flips to near-black there.
 */

/** Top of the band the label covers, as a fraction of the cover height. */
export const COVER_LABEL_BAND_TOP = 0.87;

/** Mean band luminance above which the cover counts as light. */
export const LIGHT_BAND_THRESHOLD = 0.45;

export type CoverTone = 'light' | 'dark';

/** WCAG relative luminance of an 8-bit RGB triplet. */
export function relativeLuminance(r: number, g: number, b: number): number {
  const channel = (value: number) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * Tone for a band luminance. An unreadable cover keeps the white label: the
 * fallback art is dark, and so is every cover that failed to decode.
 */
export function toneForLuminance(luminance: number | null): CoverTone {
  if (luminance === null || Number.isNaN(luminance)) return 'dark';
  return luminance > LIGHT_BAND_THRESHOLD ? 'light' : 'dark';
}

const samples = new Map<string, Promise<number | null>>();

/**
 * Mean luminance of the bottom band of a cover, sampled on a 64x64 canvas.
 * Blob and same-origin covers read back fine; a tainted or broken one resolves
 * to null and keeps the white label. Results are cached per src because the
 * carousel renders the same cover on every animation frame.
 */
export function sampleCoverBand(src: string): Promise<number | null> {
  const cached = samples.get(src);
  if (cached) return cached;

  const job = (async (): Promise<number | null> => {
    try {
      const image = new Image();
      image.decoding = 'async';
      image.src = src;
      await image.decode();

      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(image, 0, 0, size, size);

      const top = Math.floor(size * COVER_LABEL_BAND_TOP);
      const band = ctx.getImageData(0, top, size, size - top).data;
      let total = 0;
      let pixels = 0;
      for (let i = 0; i < band.length; i += 4) {
        total += relativeLuminance(band[i], band[i + 1], band[i + 2]);
        pixels += 1;
      }
      return pixels > 0 ? total / pixels : null;
    } catch {
      return null;
    }
  })();

  samples.set(src, job);
  return job;
}
