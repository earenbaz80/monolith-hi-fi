import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRANSPORT_FRAME,
  DEFAULT_TRANSPORT_SCALE,
  parseTransportFrame,
  parseTransportScale,
  TRANSPORT_FRAMES,
  TRANSPORT_SCALES,
  TRANSPORT_SCALE_VALUE,
} from '../src/utils/transportAppearance';

describe('parseTransportScale', () => {
  it('accepts every offered size', () => {
    for (const scale of TRANSPORT_SCALES) {
      expect(parseTransportScale(scale)).toBe(scale);
    }
  });

  it('falls back to the normal size on anything else', () => {
    expect(parseTransportScale(null)).toBe(DEFAULT_TRANSPORT_SCALE);
    expect(parseTransportScale('huge')).toBe(DEFAULT_TRANSPORT_SCALE);
    expect(parseTransportScale('')).toBe(DEFAULT_TRANSPORT_SCALE);
  });

  it('keeps normal at 1 so the deck is unchanged by default', () => {
    expect(TRANSPORT_SCALE_VALUE.normal).toBe(1);
    expect(TRANSPORT_SCALE_VALUE.small).toBeLessThan(1);
    expect(TRANSPORT_SCALE_VALUE.large).toBeGreaterThan(1);
  });
});

describe('parseTransportFrame', () => {
  it('accepts every offered frame', () => {
    for (const frame of TRANSPORT_FRAMES) {
      expect(parseTransportFrame(frame)).toBe(frame);
    }
  });

  it('falls back to no frame on anything else', () => {
    expect(parseTransportFrame(undefined)).toBe(DEFAULT_TRANSPORT_FRAME);
    expect(parseTransportFrame('circle')).toBe(DEFAULT_TRANSPORT_FRAME);
  });
});
