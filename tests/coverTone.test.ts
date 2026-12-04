import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LIGHT_BAND_THRESHOLD,
  relativeLuminance,
  sampleCoverBand,
  toneForLuminance,
} from '../src/utils/coverTone';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('toneForLuminance', () => {
  it('flips to the dark label only above 0.45', () => {
    expect(LIGHT_BAND_THRESHOLD).toBe(0.45);

    // A light band (the LA CALLE cover measured 0.926) gets the near-black text.
    expect(toneForLuminance(0.926)).toBe('light');
    expect(toneForLuminance(1)).toBe('light');
    expect(toneForLuminance(LIGHT_BAND_THRESHOLD + 0.0001)).toBe('light');

    // The threshold itself stays white: the comparison is strict.
    expect(toneForLuminance(LIGHT_BAND_THRESHOLD)).toBe('dark');
    expect(toneForLuminance(0.44)).toBe('dark');
    expect(toneForLuminance(0)).toBe('dark');
  });

  it('keeps the white label when the cover could not be read', () => {
    expect(toneForLuminance(null)).toBe('dark');
    expect(toneForLuminance(Number.NaN)).toBe('dark');
  });
});

describe('relativeLuminance', () => {
  it('maps the ends of the scale and a mid grey', () => {
    expect(relativeLuminance(0, 0, 0)).toBe(0);
    expect(relativeLuminance(255, 255, 255)).toBe(1);
    expect(relativeLuminance(128, 128, 128)).toBeCloseTo(0.2159, 4);
  });

  it('feeds the tone: an off-white cover counts as light', () => {
    expect(toneForLuminance(relativeLuminance(250, 247, 240))).toBe('light');
  });
});

describe('sampleCoverBand', () => {
  it('resolves to null for a cover that will not decode, and that keeps the white label', async () => {
    vi.stubGlobal(
      'Image',
      class {
        decoding = '';
        src = '';
        decode() {
          return Promise.reject(new Error('no art'));
        }
      }
    );

    const luminance = await sampleCoverBand('broken-cover://missing');

    expect(luminance).toBeNull();
    expect(toneForLuminance(luminance)).toBe('dark');
  });

  it('resolves to null when there is no canvas to read the pixels back from', async () => {
    // Decoding succeeds but the readback cannot: no DOM in this environment,
    // and no 2d context when there is one. Either way the label stays white.
    vi.stubGlobal(
      'Image',
      class {
        decoding = '';
        src = '';
        async decode() {}
      }
    );

    expect(await sampleCoverBand('plain-cover://no-canvas')).toBeNull();
  });

  it('caches the sampling per src so the carousel decodes a cover once', async () => {
    let decoded = 0;
    vi.stubGlobal(
      'Image',
      class {
        decoding = '';
        src = '';
        decode() {
          decoded += 1;
          return Promise.reject(new Error('no art'));
        }
      }
    );

    const first = sampleCoverBand('cached-cover://once');
    const second = sampleCoverBand('cached-cover://once');

    expect(second).toBe(first);
    await Promise.all([first, second]);
    expect(decoded).toBe(1);
  });
});
