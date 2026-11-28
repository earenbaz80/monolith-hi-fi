/**
 * Frame fixtures for the Galaxy Buds protocol.
 *
 * The plain fixtures are derived from the published frame layout, not captured
 * from hardware: the framing and the battery offsets come from
 * galaxy-buds-menubar's PROTOCOL.md (checked there on a Buds 3 FE) and from
 * HyperEars' Buds2 Pro notes; the codec re-encodes them here so both sides of
 * the wire are exercised.
 *
 * The `CAPTURED_*` fixtures at the bottom are the opposite: payloads published by
 * third parties that ran them against real earbuds. They carry their `source`, so
 * a reader can tell a documented layout from an observed one. Keep the two kinds
 * apart: these are the evidence, the others only follow the spec.
 */

export interface FrameFixture {
  name: string;
  msgId: number;
  payload: number[];
  /** CRC over `msgId + payload`, when the source publishes it instead of computing it. */
  expectedCrc?: number;
  /** Wire bytes as they were captured, when the source prints the whole frame. */
  wire?: number[];
  /** Origin of a captured fixture; absent on the layout-derived ones. */
  source?: string;
}

/** `0x60`: left 64 %, right 63 %, placement 1, case 50 %. */
export const STATUS_060_WITH_CASE: FrameFixture = {
  name: 'status-060-with-case',
  msgId: 0x60,
  payload: [0x00, 64, 63, 0x00, 0x00, 0x01, 50],
};

/** `0x60` while the buds are out of the case: the case byte reports 0. */
export const STATUS_060_WITHOUT_CASE: FrameFixture = {
  name: 'status-060-without-case',
  msgId: 0x60,
  payload: [0x00, 72, 71, 0x00, 0x00, 0x00, 0x00],
};

/** `0x61`: left 62 %, right 61 %, coupled 1, primary 0, placement 1, case 40 %. */
export const EXTENDED_STATUS_061: FrameFixture = {
  name: 'extended-status-061',
  msgId: 0x61,
  payload: [0x00, 0x00, 62, 61, 0x01, 0x00, 0x01, 40],
};

/** `0x77` reporting ANC, using the candidate mode mapping. */
export const NOISE_UPDATE_077_ANC: FrameFixture = {
  name: 'noise-update-077-anc',
  msgId: 0x77,
  payload: [0x01],
};

/**
 * Captured `0x61`: real payload and real CRC taken off the wire by timschneeb.
 * The gist publishes the 21 wire bytes, so both the CRC (`0f f3`, little-endian)
 * and the framing are checked against bytes nobody derived from our codec. The
 * same body and CRC are reproduced by akafrmn/omarchy-galaxy-buds-pro in
 * `tests/test_protocol.py` (`test_crc_matches_reference_frame`).
 *
 * Left 75 %, right 95 %, case byte 0 (not in the case), coupled 1, primary 0,
 * placement 0. The case byte exercises the "0 means unknown" rule on a real
 * frame instead of a hand-written one.
 *
 * Source: https://gist.github.com/timschneeb/435b625418945592d7a0a3f04adc67b0
 */
export const CAPTURED_EXTENDED_STATUS_061: FrameFixture = {
  name: 'captured-extended-status-061',
  msgId: 0x61,
  payload: [0x02, 0x00, 0x4b, 0x5f, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x00, 0x02, 0x00, 0x13],
  expectedCrc: 0xf30f,
  wire: [
    0xfd, 0x11, 0x00, 0x61, 0x02, 0x00, 0x4b, 0x5f, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x00, 0x02,
    0x00, 0x13, 0x0f, 0xf3, 0xdd,
  ],
  source: 'gist timschneeb 435b625 (payload, CRC and wire bytes)',
};

/**
 * Captured `0x61` from a Galaxy Buds 3 Pro (SM-R630, R630XXU0AZG2, revision 4)
 * with a custom EQ curve applied from Galaxy Wearable. 61 payload bytes; the
 * source prints only the body, so the length word and the CRC are ours.
 *
 * Left 92 %, right 100 %, case 83 %, coupled 1, primary 0 (right), placement
 * `0x23` (left out of the ear, right in the case), custom EQ in byte 9, noise
 * control off in byte 12.
 *
 * Source: https://github.com/akafrmn/omarchy-galaxy-buds-pro
 * (`tests/test_protocol.py`, constant `BUDS3PRO_CUSTOM_EQ`).
 */
export const CAPTURED_BUDS3PRO_061_REV4: FrameFixture = {
  name: 'captured-buds3pro-061-rev4',
  msgId: 0x61,
  payload: [
    0x04, 0x08, 0x5c, 0x64, 0x01, 0x00, 0x23, 0x53, 0x00, 0x06, 0xff, 0x22, 0x00, 0x00, 0x55, 0x01,
    0x55, 0x01, 0x03, 0x00, 0x04, 0x5a, 0x00, 0x04, 0x04, 0x10, 0x00, 0x01, 0x00, 0x00, 0x00, 0x02,
    0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x01,
    0x00, 0x02, 0x00, 0x03, 0x00, 0x01, 0xff, 0x01, 0x02, 0x00, 0x00, 0x00, 0x00,
  ],
  source: 'akafrmn/omarchy-galaxy-buds-pro, BUDS3PRO_CUSTOM_EQ (SM-R630, rev 4)',
};
