/**
 * Galaxy Buds control protocol, pure layer.
 *
 * The earbuds exchange binary messages over a Classic Bluetooth RFCOMM socket
 * (SPP), not over BLE. Each frame is
 *
 *   FD | length(2 LE, low 10 bits) | msgId(1) | payload(N) | CRC16(2 LE) | DD
 *
 * where `length = 1 (msgId) + N + 2 (CRC)` and the CRC is CRC-16/XMODEM over
 * `msgId + payload`. RFCOMM does not preserve message boundaries: a read can
 * carry two frames or half of one, so the decoder buffers and resynchronises on
 * the preamble, and only a complete frame with a valid CRC is ever handed on.
 *
 * Message ids and the battery offsets come from published protocol notes
 * (galaxy-buds-menubar's PROTOCOL.md, checked on a Buds 3 FE; HyperEars'
 * Buds2 Pro notes) and from GalaxyBudsClient as the reference implementation.
 * Anything marked "candidate" there is kept as a raw number here instead of
 * being reinterpreted: the hardware spike confirms it, not this module.
 */

export const FRAME_PREAMBLE = 0xfd;
export const FRAME_POSTAMBLE = 0xdd;
/** msgId (1 byte) + CRC (2 bytes): the smallest frame the format allows. */
const MIN_FRAME_LENGTH = 3;
const LENGTH_MASK = 0x03ff;

/** CRC-16/XMODEM: polynomial 0x1021, initial value 0, no reflection. */
export function crc16Xmodem(
  bytes: ArrayLike<number>,
  start = 0,
  end = bytes.length
): number {
  let crc = 0;
  for (let index = start; index < end; index += 1) {
    crc ^= (bytes[index] & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

export interface BudsFrame {
  msgId: number;
  payload: Uint8Array;
  /** Upper bits of the length word: response/fragment flags on received frames. */
  flags: number;
}

/** Builds the wire bytes. Flags are only meaningful on the frames we receive. */
export function encodeBudsFrame(frame: {
  msgId: number;
  payload?: ArrayLike<number>;
  flags?: number;
}): Uint8Array {
  const payload = frame.payload ? Uint8Array.from(frame.payload) : new Uint8Array(0);
  const length = 1 + payload.length + 2;
  if (length > LENGTH_MASK) {
    throw new RangeError(`Buds frame payload is too large (${payload.length} bytes)`);
  }

  // preamble + length word + `length` bytes + postamble
  const out = new Uint8Array(4 + length);
  out[0] = FRAME_PREAMBLE;
  const header = (((frame.flags ?? 0) & 0x3f) << 10) | length;
  out[1] = header & 0xff;
  out[2] = (header >> 8) & 0xff;
  out[3] = frame.msgId & 0xff;
  out.set(payload, 4);

  const crc = crc16Xmodem(out.subarray(3, 4 + payload.length));
  out[4 + payload.length] = crc & 0xff;
  out[5 + payload.length] = (crc >> 8) & 0xff;
  out[6 + payload.length] = FRAME_POSTAMBLE;
  return out;
}

/**
 * Streaming decoder. Bytes arrive in arbitrary chunks; `push` returns whatever
 * complete, checksummed frames the buffer now contains and keeps the rest for
 * the next call. Garbage before a preamble and frames with a broken CRC are
 * dropped byte by byte, so a false `FD` inside a payload cannot swallow the
 * frame that follows it.
 */
export class BudsFrameDecoder {
  private buffer = new Uint8Array(0);
  private dropped = 0;

  /** Bytes discarded while resynchronising, for the spike's logs. */
  get droppedBytes(): number {
    return this.dropped;
  }

  /** Bytes held back because the frame is still incomplete. */
  get pendingBytes(): number {
    return this.buffer.length;
  }

  reset(): void {
    this.buffer = new Uint8Array(0);
    this.dropped = 0;
  }

  push(chunk: ArrayLike<number>): BudsFrame[] {
    if (chunk.length > 0) {
      const merged = new Uint8Array(this.buffer.length + chunk.length);
      merged.set(this.buffer, 0);
      merged.set(Uint8Array.from(Array.from(chunk)), this.buffer.length);
      this.buffer = merged;
    }

    const frames: BudsFrame[] = [];

    for (;;) {
      const start = this.buffer.indexOf(FRAME_PREAMBLE);
      if (start < 0) {
        this.dropped += this.buffer.length;
        this.buffer = new Uint8Array(0);
        break;
      }
      if (start > 0) {
        this.dropped += start;
        this.buffer = this.buffer.subarray(start);
      }
      if (this.buffer.length < 3) break;

      const header = this.buffer[1] | (this.buffer[2] << 8);
      const length = header & LENGTH_MASK;
      if (length < MIN_FRAME_LENGTH) {
        this.dropOne();
        continue;
      }

      // preamble (1) + length word (2) + the counted bytes + postamble (1)
      const total = 4 + length;
      if (this.buffer.length < total) break;

      const postamble = this.buffer[total - 1];
      const storedCrc = this.buffer[total - 3] | (this.buffer[total - 2] << 8);
      const computedCrc = crc16Xmodem(this.buffer.subarray(3, total - 3));
      if (postamble !== FRAME_POSTAMBLE || storedCrc !== computedCrc) {
        this.dropOne();
        continue;
      }

      frames.push({
        msgId: this.buffer[3],
        payload: this.buffer.slice(4, total - 3),
        flags: header >> 10,
      });
      this.buffer = this.buffer.subarray(total);
    }

    if (this.buffer.length === 0) this.buffer = new Uint8Array(0);
    return frames;
  }

  private dropOne(): void {
    this.dropped += 1;
    this.buffer = this.buffer.subarray(1);
  }
}

/** Convenience for a complete buffer (tests, captured logs). */
export function decodeBudsFrames(bytes: ArrayLike<number>): BudsFrame[] {
  return new BudsFrameDecoder().push(bytes);
}

export const MSG_STATUS_060 = 0x60;
export const MSG_EXTENDED_STATUS_061 = 0x61;
export const MSG_NOISE_UPDATE_077 = 0x77;

/**
 * Noise modes. The wire values are the mapping published as a candidate by the
 * Buds 3 FE notes and still unconfirmed on hardware: decode captures with this
 * module before trusting it.
 */
export type NoiseMode = 'off' | 'anc' | 'ambient' | 'adaptive';

export const NOISE_MODE_VALUES: Readonly<Record<NoiseMode, number>> = {
  off: 0,
  anc: 1,
  ambient: 2,
  adaptive: 3,
};

export function decodeNoiseMode(value: number): NoiseMode | null {
  const entry = Object.entries(NOISE_MODE_VALUES).find(([, code]) => code === value);
  return entry ? (entry[0] as NoiseMode) : null;
}

export interface BudsBattery {
  /** Percent, or null when the bud did not report (the byte is 0). */
  left: number | null;
  right: number | null;
  caseBattery: number | null;
}

/** A battery byte of 0 means "not reported"; anything above 100 is clamped. */
function batteryPercent(byte: number | undefined): number | null {
  if (byte === undefined || byte === 0) return null;
  return byte > 100 ? 100 : byte;
}

export interface BudsStatus060 {
  battery: BudsBattery;
  /** Raw placement byte: offsets are known, its encoding is not. */
  placement: number | null;
  /** Whole payload, so the spike can confirm the fields this module skips. */
  raw: number[];
}

/** `0x60` STATUS_UPDATED: `p[1]=left p[2]=right p[5]=placement p[6]=case`. */
export function parseStatus060(payload: ArrayLike<number>): BudsStatus060 | null {
  if (payload.length < 3) return null;
  return {
    battery: {
      left: batteryPercent(payload[1]),
      right: batteryPercent(payload[2]),
      caseBattery: payload.length > 6 ? batteryPercent(payload[6]) : null,
    },
    placement: payload.length > 5 ? payload[5] : null,
    raw: Array.from({ length: payload.length }, (_, index) => payload[index]),
  };
}

export interface BudsStatus061 {
  battery: BudsBattery;
  /** Raw coupled/primary bytes: reported, not yet interpreted. */
  coupled: number | null;
  primary: number | null;
  placement: number | null;
  raw: number[];
}

/**
 * `0x61` EXTENDED_STATUS_UPDATED:
 * `p[2]=left p[3]=right p[4]=coupled p[5]=primary p[6]=placement p[7]=case`.
 */
export function parseStatus061(payload: ArrayLike<number>): BudsStatus061 | null {
  if (payload.length < 4) return null;
  return {
    battery: {
      left: batteryPercent(payload[2]),
      right: batteryPercent(payload[3]),
      caseBattery: payload.length > 7 ? batteryPercent(payload[7]) : null,
    },
    coupled: payload.length > 4 ? payload[4] : null,
    primary: payload.length > 5 ? payload[5] : null,
    placement: payload.length > 6 ? payload[6] : null,
    raw: Array.from({ length: payload.length }, (_, index) => payload[index]),
  };
}

export interface BudsNoiseUpdate {
  mode: NoiseMode | null;
  /** First payload byte, kept even when it does not map to a known mode. */
  value: number | null;
  raw: number[];
}

/**
 * `0x77` noise-mode update (buds -> host). The offset is not confirmed yet, so
 * the first byte is reported raw and only mapped when it is a known value.
 */
export function parseNoiseUpdate077(payload: ArrayLike<number>): BudsNoiseUpdate | null {
  if (payload.length === 0) return null;
  const value = payload[0];
  return {
    mode: decodeNoiseMode(value),
    value,
    raw: Array.from({ length: payload.length }, (_, index) => payload[index]),
  };
}

export type BudsFamily =
  | 'buds'
  | 'buds-plus'
  | 'buds-live'
  | 'buds-pro'
  | 'buds2'
  | 'buds2-pro'
  | 'buds-fe'
  | 'buds-core'
  | 'buds3'
  | 'buds3-pro'
  | 'buds3-fe';

export type BudsEvidence = 'verified' | 'candidate';

/**
 * What a hardware capture has actually shown, claim by claim.
 *
 * A single row used to carry one word, which forced a choice between calling a
 * whole model unconfirmed and calling it confirmed: the SM-R630 capture below
 * proves the status layout and the EQ byte and says nothing about the numeric
 * noise-mode values, so one word cannot be honest for it.
 *
 * - `statusFrames`: a third party received `0x60`/`0x61` frames from this model.
 * - `equalizer`: an EQ preset was read or written on this model.
 * - `noiseModes`: the model exposes mode switching on hardware. The wire values
 *   themselves live in `NOISE_MODE_VALUES` and stay candidate for every family.
 * - `touchpadLock`: the lock was toggled through the settings frame.
 * - `inEarDetection`: the model reports per-bud placement.
 *
 * 'verified' never means "our decoder understands it": `placement` is still a
 * raw number in `parseStatus061`, and that is deliberate.
 */
export interface BudsEvidenceReport {
  readonly statusFrames: BudsEvidence;
  readonly equalizer: BudsEvidence;
  readonly noiseModes: BudsEvidence;
  readonly touchpadLock: BudsEvidence;
  readonly inEarDetection: BudsEvidence;
}

/** No capture of this model: nothing about it is confirmed. */
const UNCONFIRMED_EVIDENCE: BudsEvidenceReport = {
  statusFrames: 'candidate',
  equalizer: 'candidate',
  noiseModes: 'candidate',
  touchpadLock: 'candidate',
  inEarDetection: 'candidate',
};

/** Rows a third party exercised end to end on hardware keep every claim. */
const CONFIRMED_EVIDENCE: BudsEvidenceReport = {
  statusFrames: 'verified',
  equalizer: 'verified',
  noiseModes: 'verified',
  touchpadLock: 'verified',
  inEarDetection: 'verified',
};

export interface BudsCapabilities {
  family: BudsFamily;
  label: string;
  /** Model numbers reported by the earbuds, normalised (`smr510`). */
  matchKeys: string[];
  noiseModes: NoiseMode[];
  equalizer: boolean;
  touchpadLock: boolean;
  inEarDetection: boolean;
  /** Per-claim hardware evidence; see `BudsEvidenceReport`. */
  evidence: BudsEvidenceReport;
}

/**
 * Capabilities per family. The noise modes follow the published model table;
 * the rest is what the shared protocol exposes on every model that reports
 * settings, so it stays conservative instead of promising a menu entry.
 */
export const BUDS_CAPABILITIES: readonly BudsCapabilities[] = [
  {
    family: 'buds3-pro',
    label: 'Galaxy Buds3 Pro',
    matchKeys: ['buds3pro', 'smr630'],
    noiseModes: ['off', 'ambient', 'anc'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    // SM-R630 (R630XXU0AZG2, revision 4): the 0x61 capture in
    // tests/fixtures/budsFrames.ts reports both batteries, the case byte,
    // coupled/primary, per-bud placement and a custom EQ preset. It never
    // exercises the numeric noise-mode values or the touchpad lock, so those
    // two stay candidate even though the rest of the row is now confirmed.
    evidence: {
      ...UNCONFIRMED_EVIDENCE,
      statusFrames: 'verified',
      equalizer: 'verified',
      inEarDetection: 'verified',
    },
  },
  // The FE row comes before the plain Buds3 row: "buds3fe" contains "buds3",
  // and the table is searched in order, so the shorter key would swallow it.
  {
    family: 'buds3-fe',
    label: 'Galaxy Buds3 FE',
    matchKeys: ['buds3fe'],
    noiseModes: ['off', 'ambient', 'anc'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    evidence: CONFIRMED_EVIDENCE,
  },
  {
    family: 'buds3',
    label: 'Galaxy Buds3',
    matchKeys: ['buds3', 'smr530'],
    noiseModes: ['off', 'ambient', 'anc'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    evidence: UNCONFIRMED_EVIDENCE,
  },
  {
    family: 'buds2-pro',
    label: 'Galaxy Buds2 Pro',
    matchKeys: ['buds2pro', 'smr510'],
    noiseModes: ['off', 'ambient', 'anc'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    evidence: CONFIRMED_EVIDENCE,
  },
  {
    family: 'buds2',
    label: 'Galaxy Buds2',
    matchKeys: ['buds2', 'smr177'],
    noiseModes: ['off', 'ambient', 'anc'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    evidence: UNCONFIRMED_EVIDENCE,
  },
  {
    family: 'buds-pro',
    label: 'Galaxy Buds Pro',
    matchKeys: ['budspro', 'smr190'],
    noiseModes: ['off', 'ambient', 'anc'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    evidence: UNCONFIRMED_EVIDENCE,
  },
  {
    family: 'buds-live',
    label: 'Galaxy Buds Live',
    matchKeys: ['budslive', 'smr180'],
    noiseModes: ['off', 'anc'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    evidence: UNCONFIRMED_EVIDENCE,
  },
  {
    family: 'buds-fe',
    label: 'Galaxy Buds FE',
    matchKeys: ['budsfe'],
    noiseModes: ['off', 'ambient', 'anc'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    evidence: UNCONFIRMED_EVIDENCE,
  },
  {
    family: 'buds-core',
    label: 'Galaxy Buds Core',
    matchKeys: ['budscore', 'smr410'],
    noiseModes: ['off', 'ambient', 'anc'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    evidence: UNCONFIRMED_EVIDENCE,
  },
  {
    family: 'buds-plus',
    label: 'Galaxy Buds+',
    matchKeys: ['budsplus', 'smr175'],
    noiseModes: ['off', 'ambient'],
    equalizer: true,
    touchpadLock: true,
    inEarDetection: true,
    evidence: UNCONFIRMED_EVIDENCE,
  },
  {
    family: 'buds',
    label: 'Galaxy Buds',
    matchKeys: ['buds', 'smr170'],
    noiseModes: ['off', 'ambient'],
    equalizer: false,
    touchpadLock: false,
    inEarDetection: true,
    evidence: UNCONFIRMED_EVIDENCE,
  },
];

/**
 * Lowercase alphanumerics: "Galaxy Buds2 Pro (1A2B)" -> "buds2pro1a2b". The
 * plus sign becomes a word first, because otherwise "Buds+" normalises to
 * "buds" and would be read as the first model, and the brand prefix is dropped
 * so the rest of the app can log a name that is also a usable key.
 */
export function normalizeBudsName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\+/g, 'plus')
    .replace(/[^a-z0-9]/g, '')
    .replace(/^(samsung|galaxy)+/, '');
}

/**
 * Looks a device up by its Bluetooth name or model number. Keys are ordered
 * longest first in the table, so "buds2pro" never falls through to "buds".
 * An unknown name returns null: the caller must not assume capabilities.
 */
export function findBudsCapabilities(name: string): BudsCapabilities | null {
  const normalized = normalizeBudsName(name);
  if (!normalized) return null;
  for (const capabilities of BUDS_CAPABILITIES) {
    if (capabilities.matchKeys.some((key) => normalized.includes(key))) {
      return capabilities;
    }
  }
  return null;
}
