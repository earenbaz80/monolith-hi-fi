import { describe, expect, it } from 'vitest';
import {
  BUDS_CAPABILITIES,
  BudsFrameDecoder,
  FRAME_POSTAMBLE,
  FRAME_PREAMBLE,
  NOISE_MODE_VALUES,
  crc16Xmodem,
  decodeBudsFrames,
  decodeNoiseMode,
  encodeBudsFrame,
  findBudsCapabilities,
  normalizeBudsName,
  parseNoiseUpdate077,
  parseStatus060,
  parseStatus061,
} from '../src/services/budsProtocol';
import {
  CAPTURED_BUDS3PRO_061_REV4,
  CAPTURED_EXTENDED_STATUS_061,
  EXTENDED_STATUS_061,
  NOISE_UPDATE_077_ANC,
  STATUS_060_WITHOUT_CASE,
  STATUS_060_WITH_CASE,
  type FrameFixture,
} from './fixtures/budsFrames';

const encodeFixture = (fixture: FrameFixture) =>
  encodeBudsFrame({ msgId: fixture.msgId, payload: fixture.payload });

describe('crc16Xmodem', () => {
  it('matches the reference check value for "123456789"', () => {
    const bytes = Array.from('123456789', (char) => char.charCodeAt(0));

    expect(crc16Xmodem(bytes)).toBe(0x31c3);
  });

  it('honours the range it is given', () => {
    const bytes = [0xff, 0x01, 0x02, 0xff];

    expect(crc16Xmodem(bytes, 1, 3)).toBe(crc16Xmodem([0x01, 0x02]));
  });

  it('is zero for an empty range', () => {
    expect(crc16Xmodem([])).toBe(0);
  });
});

describe('encodeBudsFrame', () => {
  it('lays the frame out as FD | length | msgId | payload | crc | DD', () => {
    const bytes = encodeFixture(STATUS_060_WITH_CASE);
    const payload = STATUS_060_WITH_CASE.payload;
    const length = 1 + payload.length + 2;

    expect(bytes[0]).toBe(FRAME_PREAMBLE);
    expect(bytes[1] | (bytes[2] << 8)).toBe(length);
    expect(bytes[3]).toBe(0x60);
    expect(Array.from(bytes.slice(4, 4 + payload.length))).toEqual(payload);
    expect(bytes[bytes.length - 1]).toBe(FRAME_POSTAMBLE);
    expect(bytes.length).toBe(4 + length);
  });

  it('keeps the payload CRC over the message id and the payload only', () => {
    const bytes = encodeFixture(NOISE_UPDATE_077_ANC);
    const stored = bytes[bytes.length - 3] | (bytes[bytes.length - 2] << 8);

    expect(stored).toBe(crc16Xmodem([0x77, 0x01]));
  });

  it('carries the flags in the upper bits of the length word', () => {
    const bytes = encodeBudsFrame({ msgId: 0x60, payload: [1, 2, 3], flags: 0b10 });
    const header = bytes[1] | (bytes[2] << 8);

    expect(header & 0x03ff).toBe(6);
    expect(header >> 10).toBe(0b10);
    expect(decodeBudsFrames(bytes)[0].flags).toBe(0b10);
  });

  it('refuses a payload that does not fit the 10-bit length', () => {
    expect(() => encodeBudsFrame({ msgId: 0x60, payload: new Uint8Array(1030) })).toThrow(
      RangeError
    );
  });
});

describe('BudsFrameDecoder', () => {
  const status = encodeFixture(STATUS_060_WITH_CASE);
  const noise = encodeFixture(NOISE_UPDATE_077_ANC);

  it('decodes two frames that arrive in a single read', () => {
    const frames = decodeBudsFrames([...status, ...noise]);

    expect(frames.map((frame) => frame.msgId)).toEqual([0x60, 0x77]);
    expect(Array.from(frames[0].payload)).toEqual(STATUS_060_WITH_CASE.payload);
  });

  it('waits for the rest of a frame split across reads', () => {
    const decoder = new BudsFrameDecoder();

    expect(decoder.push(status.slice(0, 4))).toEqual([]);
    expect(decoder.pendingBytes).toBe(4);
    expect(decoder.push(status.slice(4, 7))).toEqual([]);
    const frames = decoder.push(status.slice(7));

    expect(frames).toHaveLength(1);
    expect(decoder.pendingBytes).toBe(0);
  });

  it('survives a byte-at-a-time stream', () => {
    const decoder = new BudsFrameDecoder();
    const frames = [...status, ...noise].flatMap((byte) => decoder.push([byte]));

    expect(frames.map((frame) => frame.msgId)).toEqual([0x60, 0x77]);
    expect(decoder.droppedBytes).toBe(0);
  });

  it('skips garbage before the preamble and counts it', () => {
    const decoder = new BudsFrameDecoder();
    const frames = decoder.push([0x00, 0x11, 0x22, ...status]);

    expect(frames).toHaveLength(1);
    expect(decoder.droppedBytes).toBe(3);
  });

  it('finds the next frame after a broken one', () => {
    const corrupted = status.slice();
    corrupted[corrupted.length - 3] ^= 0xff;
    const decoder = new BudsFrameDecoder();
    const frames = decoder.push([...corrupted, ...noise, ...status]);

    expect(frames.map((frame) => frame.msgId)).toEqual([0x77, 0x60]);
    expect(decoder.droppedBytes).toBeGreaterThan(0);
  });

  it('keeps a payload that contains the framing bytes intact', () => {
    const tricky = encodeBudsFrame({ msgId: 0x61, payload: [FRAME_PREAMBLE, 0x00, FRAME_POSTAMBLE] });
    const frames = decodeBudsFrames([...tricky, ...noise]);

    expect(frames).toHaveLength(2);
    expect(Array.from(frames[0].payload)).toEqual([FRAME_PREAMBLE, 0x00, FRAME_POSTAMBLE]);
  });

  it('drops a header whose length cannot describe a frame', () => {
    const decoder = new BudsFrameDecoder();
    const frames = decoder.push([FRAME_PREAMBLE, 0x01, 0x00, ...noise]);

    expect(frames.map((frame) => frame.msgId)).toEqual([0x77]);
    expect(decoder.droppedBytes).toBe(3);
  });

  it('starts clean after reset', () => {
    const decoder = new BudsFrameDecoder();
    decoder.push(status.slice(0, 5));
    decoder.reset();

    expect(decoder.pendingBytes).toBe(0);
    expect(decoder.droppedBytes).toBe(0);
  });
});

describe('parseStatus060', () => {
  it('reads the verified battery offsets', () => {
    const status = parseStatus060(STATUS_060_WITH_CASE.payload);

    expect(status?.battery).toEqual({ left: 64, right: 63, caseBattery: 50 });
    expect(status?.placement).toBe(1);
  });

  it('reports a battery byte of 0 as unknown instead of 0 %', () => {
    const status = parseStatus060(STATUS_060_WITHOUT_CASE.payload);

    expect(status?.battery).toEqual({ left: 72, right: 71, caseBattery: null });
  });

  it('clamps a byte above 100', () => {
    expect(parseStatus060([0, 120, 60])?.battery.left).toBe(100);
  });

  it('needs at least the two battery bytes', () => {
    expect(parseStatus060([0, 64])).toBeNull();
    expect(parseStatus060([])).toBeNull();
  });

  it('keeps the raw payload for the fields it does not decode', () => {
    expect(parseStatus060([0, 1, 2, 3, 4, 5, 6])?.raw).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('parseStatus061', () => {
  it('reads the extended offsets', () => {
    const status = parseStatus061(EXTENDED_STATUS_061.payload);

    expect(status?.battery).toEqual({ left: 62, right: 61, caseBattery: 40 });
    expect(status?.coupled).toBe(1);
    expect(status?.primary).toBe(0);
    expect(status?.placement).toBe(1);
  });

  it('leaves the case unknown when the payload stops before it', () => {
    const status = parseStatus061([0, 0, 62, 61]);

    expect(status?.battery).toEqual({ left: 62, right: 61, caseBattery: null });
    expect(status?.coupled).toBeNull();
  });

  it('needs both battery bytes', () => {
    expect(parseStatus061([0, 0, 62])).toBeNull();
  });
});

describe('captured 0x61 frames', () => {
  it('reproduces the CRC and the wire bytes published with the gist capture', () => {
    const { msgId, payload, expectedCrc, wire } = CAPTURED_EXTENDED_STATUS_061;

    expect(crc16Xmodem([msgId, ...payload])).toBe(expectedCrc);
    expect(Array.from(encodeBudsFrame({ msgId, payload }))).toEqual(wire);
  });

  it('decodes the gist capture and reports its case battery as unknown', () => {
    const frames = decodeBudsFrames(CAPTURED_EXTENDED_STATUS_061.wire ?? []);

    expect(frames).toHaveLength(1);
    expect(frames[0].msgId).toBe(0x61);
    expect(Array.from(frames[0].payload)).toEqual(CAPTURED_EXTENDED_STATUS_061.payload);

    const status = parseStatus061(frames[0].payload);
    expect(status?.battery).toEqual({ left: 75, right: 95, caseBattery: null });
    expect(status?.coupled).toBe(1);
    expect(status?.primary).toBe(0);
    expect(status?.placement).toBe(0);
  });

  it('re-encodes the Buds 3 Pro capture byte for byte through the decoder', () => {
    const { msgId, payload } = CAPTURED_BUDS3PRO_061_REV4;
    const frame = encodeBudsFrame({ msgId, payload });

    // 61 payload bytes: length = 1 + 61 + 2 = 64, so the frame is 68 bytes.
    expect(payload).toHaveLength(61);
    expect(frame.length).toBe(68);
    expect(frame[1] | (frame[2] << 8)).toBe(0x40);
    expect(frame[0]).toBe(FRAME_PREAMBLE);
    expect(frame[frame.length - 1]).toBe(FRAME_POSTAMBLE);

    const decoder = new BudsFrameDecoder();
    const frames = decoder.push(frame);
    expect(frames).toHaveLength(1);
    expect(decoder.pendingBytes).toBe(0);
    expect(decoder.droppedBytes).toBe(0);
    expect(Array.from(frames[0].payload)).toEqual(payload);
  });

  it('parses the Buds 3 Pro capture at the documented offsets', () => {
    const status = parseStatus061(CAPTURED_BUDS3PRO_061_REV4.payload);

    expect(status?.battery).toEqual({ left: 92, right: 100, caseBattery: 83 });
    expect(status?.coupled).toBe(1);
    expect(status?.primary).toBe(0);
    expect(status?.placement).toBe(0x23);
    expect(status?.raw).toHaveLength(61);
  });
});

describe('parseNoiseUpdate077 and modes', () => {
  it('maps the candidate wire values and round-trips them', () => {
    expect(decodeNoiseMode(NOISE_MODE_VALUES.off)).toBe('off');
    expect(decodeNoiseMode(NOISE_MODE_VALUES.anc)).toBe('anc');
    expect(decodeNoiseMode(NOISE_MODE_VALUES.ambient)).toBe('ambient');
    expect(decodeNoiseMode(NOISE_MODE_VALUES.adaptive)).toBe('adaptive');
    expect(decodeNoiseMode(9)).toBeNull();
  });

  it('parses the update frame', () => {
    const update = parseNoiseUpdate077(NOISE_UPDATE_077_ANC.payload);

    expect(update).toEqual({ mode: 'anc', value: 1, raw: [1] });
  });

  it('keeps an unknown value instead of guessing a mode', () => {
    const update = parseNoiseUpdate077([0x7f, 0x00]);

    expect(update?.mode).toBeNull();
    expect(update?.value).toBe(0x7f);
    expect(update?.raw).toEqual([0x7f, 0x00]);
  });

  it('returns nothing for an empty payload', () => {
    expect(parseNoiseUpdate077([])).toBeNull();
  });
});

describe('capabilities', () => {
  it('normalises punctuation, accents and the plus sign', () => {
    expect(normalizeBudsName('Galaxy Buds2 Pro (1A2B)')).toBe('buds2pro1a2b');
    expect(normalizeBudsName('Buds+')).toBe('budsplus');
  });

  it('matches the family from the name or the model number', () => {
    expect(findBudsCapabilities('Galaxy Buds2 Pro')?.family).toBe('buds2-pro');
    expect(findBudsCapabilities('SM-R510')?.family).toBe('buds2-pro');
    expect(findBudsCapabilities('Galaxy Buds3 Pro (1A2B)')?.family).toBe('buds3-pro');
    expect(findBudsCapabilities('Galaxy Buds+')?.family).toBe('buds-plus');
    expect(findBudsCapabilities('Galaxy Buds Live')?.family).toBe('buds-live');
  });

  it('does not read a Buds Live as the first model', () => {
    expect(findBudsCapabilities('Buds Live')?.noiseModes).toEqual(['off', 'anc']);
    expect(findBudsCapabilities('Buds')?.noiseModes).toEqual(['off', 'ambient']);
  });

  it('returns null for an unknown device instead of assuming settings', () => {
    expect(findBudsCapabilities('Some Other Headphones')).toBeNull();
    expect(findBudsCapabilities('')).toBeNull();
  });

  it('keeps the base Buds family last, so no longer key falls through to it', () => {
    expect(BUDS_CAPABILITIES[BUDS_CAPABILITIES.length - 1].family).toBe('buds');
  });

  it('lists the tri-state families with ANC and ambient', () => {
    for (const family of ['buds2-pro', 'buds3', 'buds-fe'] as const) {
      const model = BUDS_CAPABILITIES.find((entry) => entry.family === family);

      expect(model?.noiseModes).toEqual(['off', 'ambient', 'anc']);
    }
  });

  it('promotes only the claims the SM-R630 capture supports', () => {
    // The 0x61 fixture proves the status layout, the EQ byte and the per-bud
    // placement. The numeric mode values and the touchpad were never exercised
    // by it, so they stay candidate.
    expect(findBudsCapabilities('SM-R630')?.evidence).toEqual({
      statusFrames: 'verified',
      equalizer: 'verified',
      noiseModes: 'candidate',
      touchpadLock: 'candidate',
      inEarDetection: 'verified',
    });
  });

  it('keeps a model with no capture fully candidate', () => {
    expect(findBudsCapabilities('SM-R530')?.evidence).toEqual({
      statusFrames: 'candidate',
      equalizer: 'candidate',
      noiseModes: 'candidate',
      touchpadLock: 'candidate',
      inEarDetection: 'candidate',
    });
  });

  it('does not downgrade the rows a third party already confirmed', () => {
    for (const [name, family] of [
      ['SM-R510', 'buds2-pro'],
      ['Buds3 FE', 'buds3-fe'],
    ] as const) {
      const model = findBudsCapabilities(name);

      // The family too: "buds3fe" contains "buds3", so a shorter key ahead of
      // it in the table would answer with the wrong row.
      expect(model?.family).toBe(family);
      expect(model?.evidence).toEqual({
        statusFrames: 'verified',
        equalizer: 'verified',
        noiseModes: 'verified',
        touchpadLock: 'verified',
        inEarDetection: 'verified',
      });
    }
  });
});
