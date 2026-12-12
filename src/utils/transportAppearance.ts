/**
 * Shape of the transport keys under the deck: their size and the optional
 * plate behind them. Both are appearance choices, so they live here and are
 * read the same way as the wave style: a small localStorage entry.
 */
export type TransportScale = 'small' | 'normal' | 'large';

/** Size factor applied to every key and glyph of the transport row. */
export const TRANSPORT_SCALES: readonly TransportScale[] = ['small', 'normal', 'large'];

export const TRANSPORT_SCALE_VALUE: Record<TransportScale, number> = {
  small: 0.85,
  normal: 1,
  large: 1.15,
};

export const DEFAULT_TRANSPORT_SCALE: TransportScale = 'normal';

/**
 * Plate behind each key. `none` is the bare deck: the glyph floats on the
 * surface and only its drop-shadow tells it apart from the chassis.
 */
export type TransportFrame = 'none' | 'square' | 'round';

export const TRANSPORT_FRAMES: readonly TransportFrame[] = ['none', 'square', 'round'];

export const DEFAULT_TRANSPORT_FRAME: TransportFrame = 'none';

export const TRANSPORT_SCALE_STORAGE_KEY = 'monolith-transport-scale';
export const TRANSPORT_FRAME_STORAGE_KEY = 'monolith-transport-frame';

export function parseTransportScale(value: string | null | undefined): TransportScale {
  return TRANSPORT_SCALES.includes(value as TransportScale)
    ? (value as TransportScale)
    : DEFAULT_TRANSPORT_SCALE;
}

export function parseTransportFrame(value: string | null | undefined): TransportFrame {
  return TRANSPORT_FRAMES.includes(value as TransportFrame)
    ? (value as TransportFrame)
    : DEFAULT_TRANSPORT_FRAME;
}

export function loadStoredTransportScale(): TransportScale {
  try {
    return parseTransportScale(localStorage.getItem(TRANSPORT_SCALE_STORAGE_KEY));
  } catch {
    return DEFAULT_TRANSPORT_SCALE;
  }
}

export function loadStoredTransportFrame(): TransportFrame {
  try {
    return parseTransportFrame(localStorage.getItem(TRANSPORT_FRAME_STORAGE_KEY));
  } catch {
    return DEFAULT_TRANSPORT_FRAME;
  }
}
