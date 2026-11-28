import { describe, expect, it } from 'vitest';
import { decodeTextBytes } from '../src/utils/textDecoding';

const bytes = (...values: number[]) => Uint8Array.from(values);

/** "Corazón" in UTF-8. */
const CORAZON_UTF8 = bytes(0x43, 0x6f, 0x72, 0x61, 0x7a, 0xc3, 0xb3, 0x6e);
/** "Corazón" in Windows-1252: 0xf3 is not a valid UTF-8 byte. */
const CORAZON_WIN1252 = bytes(0x43, 0x6f, 0x72, 0x61, 0x7a, 0xf3, 0x6e);

describe('decodeTextBytes', () => {
  it('decodes plain ASCII', () => {
    expect(decodeTextBytes(bytes(0x68, 0x69))).toBe('hi');
  });

  it('decodes UTF-8 accents', () => {
    expect(decodeTextBytes(CORAZON_UTF8)).toBe('Corazón');
  });

  it('falls back to Windows-1252 when the bytes are not valid UTF-8', () => {
    expect(decodeTextBytes(CORAZON_WIN1252)).toBe('Corazón');
  });

  it('keeps the punctuation that Windows-1252 adds over Latin-1', () => {
    // 0x92 is the right single quote; Latin-1 would render a control char.
    expect(decodeTextBytes(bytes(0x4d, 0x92, 0x73))).toBe('M’s');
  });

  it('strips a UTF-8 BOM', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...CORAZON_UTF8]);

    expect(decodeTextBytes(withBom)).toBe('Corazón');
  });

  it('honours a UTF-16 little-endian BOM', () => {
    expect(decodeTextBytes(bytes(0xff, 0xfe, 0x43, 0x00, 0x6f, 0x00))).toBe('Co');
  });

  it('honours a UTF-16 big-endian BOM', () => {
    expect(decodeTextBytes(bytes(0xfe, 0xff, 0x00, 0x43, 0x00, 0x6f))).toBe('Co');
  });

  it('returns an empty string for an empty file', () => {
    expect(decodeTextBytes(bytes())).toBe('');
  });

  it('never throws on arbitrary bytes', () => {
    expect(() => decodeTextBytes(bytes(0x00, 0xff, 0x81, 0xfe, 0x7f))).not.toThrow();
  });
});
