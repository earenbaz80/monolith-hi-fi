/**
 * Frame fixtures for the Galaxy Buds protocol.
 *
 * IMPORTANT: these payloads are derived from the published frame layout, not
 * captured from hardware. The framing and the battery offsets come from
 * galaxy-buds-menubar's PROTOCOL.md (checked there on a Buds 3 FE) and from
 * HyperEars' Buds2 Pro notes; the codec re-encodes them here so both sides of
 * the wire are exercised.
 *
 * When the hardware spike runs, paste the real captures below with the raw hex
 * next to each one and keep them side by side with these: the layout-compatible
 * fixtures stay as the "protocol as documented" baseline.
 */

export interface FrameFixture {
  name: string;
  msgId: number;
  payload: number[];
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
