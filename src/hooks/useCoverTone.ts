import { useEffect, useState } from 'react';
import { sampleCoverBand, toneForLuminance, type CoverTone } from '../utils/coverTone';

/**
 * Tone for the album label sitting on a cover: 'light' when the bottom band of
 * the art is bright enough to swallow white text. Starts on 'dark' (the white
 * label) so the first frame never flashes a dark label on dark art.
 */
export function useCoverTone(src: string | null | undefined): CoverTone {
  const [tone, setTone] = useState<CoverTone>('dark');

  useEffect(() => {
    if (!src) {
      setTone('dark');
      return;
    }
    let alive = true;
    void sampleCoverBand(src).then((luminance) => {
      if (alive) setTone(toneForLuminance(luminance));
    });
    return () => {
      alive = false;
    };
  }, [src]);

  return tone;
}
