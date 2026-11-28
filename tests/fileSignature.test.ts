import { describe, expect, it } from 'vitest';
import {
  fileContentChanged,
  fileSignaturesMatch,
  isLegacyFileSignature,
  parseFileSignature,
} from '../src/services/fileSignature';
import { computeFileSignature } from '../src/services/libraryFolderScanner';

function fakeFile(name: string, size: number, lastModified: number): File {
  return { name, size, lastModified } as unknown as File;
}

describe('computeFileSignature', () => {
  it('includes the modification time so an edited file gets a new signature', () => {
    const before = computeFileSignature(fakeFile('tema.flac', 1024, 1_700_000_000_000));
    const edited = computeFileSignature(fakeFile('tema.flac', 1024, 1_700_000_090_000));

    expect(before).toBe('tema.flac::1024::1700000000000');
    expect(edited).not.toBe(before);
  });

  it('changes when the size changes, even with the same name', () => {
    const a = computeFileSignature(fakeFile('tema.flac', 1024, 1_700_000_000_000));
    const b = computeFileSignature(fakeFile('tema.flac', 2048, 1_700_000_000_000));

    expect(a).not.toBe(b);
  });
});

describe('parseFileSignature', () => {
  it('reads current signatures', () => {
    expect(parseFileSignature('tema.flac::1024::1700000000000')).toEqual({
      name: 'tema.flac',
      size: 1024,
      mtime: 1_700_000_000_000,
    });
  });

  it('reads legacy signatures without a modification time', () => {
    expect(parseFileSignature('tema.flac::1024')).toEqual({ name: 'tema.flac', size: 1024 });
  });

  it('keeps names that contain the separator intact', () => {
    expect(parseFileSignature('mi::tema.flac::1024::1700000000000')).toEqual({
      name: 'mi::tema.flac',
      size: 1024,
      mtime: 1_700_000_000_000,
    });
    expect(parseFileSignature('mi::tema.flac::1024')).toEqual({
      name: 'mi::tema.flac',
      size: 1024,
    });
  });

  it('rejects malformed signatures', () => {
    expect(parseFileSignature('')).toBeNull();
    expect(parseFileSignature('tema.flac')).toBeNull();
    expect(parseFileSignature('tema.flac::no-number')).toBeNull();
  });

  it('flags only two-segment signatures as legacy', () => {
    expect(isLegacyFileSignature('tema.flac::1024')).toBe(true);
    expect(isLegacyFileSignature('tema.flac::1024::1700000000000')).toBe(false);
  });
});

describe('fileContentChanged', () => {
  it('ignores a new modification time when the size is the same', () => {
    expect(fileContentChanged('a.flac::10::5', 'a.flac::10::999')).toBe(false);
  });

  it('reports a change when the size differs', () => {
    expect(fileContentChanged('a.flac::10::5', 'a.flac::11::5')).toBe(true);
    expect(fileContentChanged('a.flac::10', 'a.flac::11::5')).toBe(true);
  });

  it('reports a change when the file was replaced by another one', () => {
    expect(fileContentChanged('a.flac::10::5', 'b.flac::10::5')).toBe(true);
  });

  it('keeps a legacy signature with the same size as unchanged', () => {
    expect(fileContentChanged('a.flac::10', 'a.flac::10::999')).toBe(false);
  });

  it('has no baseline when the stored signature is absent, empty or unreadable', () => {
    expect(fileContentChanged(undefined, 'a.flac::10::5')).toBe(false);
    expect(fileContentChanged('', 'a.flac::10::5')).toBe(false);
    expect(fileContentChanged('basura', 'a.flac::10::5')).toBe(false);
  });
});

describe('fileSignaturesMatch', () => {
  it('matches identical signatures', () => {
    expect(fileSignaturesMatch('a.flac::10::5', 'a.flac::10::5')).toBe(true);
  });

  it('rejects the same file after it was edited', () => {
    expect(fileSignaturesMatch('a.flac::10::5', 'a.flac::10::6')).toBe(false);
    expect(fileSignaturesMatch('a.flac::10::5', 'a.flac::11::5')).toBe(false);
  });

  it('treats a legacy signature as the same file when name and size agree', () => {
    expect(fileSignaturesMatch('a.flac::10', 'a.flac::10::6')).toBe(true);
  });

  it('does not match a legacy signature with a different size or name', () => {
    expect(fileSignaturesMatch('a.flac::10', 'a.flac::11::5')).toBe(false);
    expect(fileSignaturesMatch('a.flac::10', 'b.flac::10::5')).toBe(false);
  });

  it('never matches an absent or unparseable stored signature', () => {
    expect(fileSignaturesMatch(undefined, 'a.flac::10::5')).toBe(false);
    expect(fileSignaturesMatch('basura', 'a.flac::10::5')).toBe(false);
  });
});
