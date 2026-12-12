import { describe, expect, it } from 'vitest';
import { buildLibraryIndex, indexLetterOf } from '../src/utils/libraryIndex';

describe('indexLetterOf', () => {
  it('uses the first letter without accents', () => {
    expect(indexLetterOf('Álbum')).toBe('A');
    expect(indexLetterOf('ñandú')).toBe('N');
  });

  it('puts everything that is not a Latin letter under #', () => {
    expect(indexLetterOf('1989')).toBe('#');
    expect(indexLetterOf('Лучшие песни')).toBe('#');
    expect(indexLetterOf('¡Adelante!')).toBe('#');
    expect(indexLetterOf('')).toBe('#');
  });
});

describe('buildLibraryIndex', () => {
  it('keeps the first item of every letter, in list order', () => {
    expect(buildLibraryIndex(['Abbey Road', 'Blue', 'Breathe', 'Zooropa'])).toEqual([
      { letter: 'A', index: 0 },
      { letter: 'B', index: 1 },
      { letter: 'Z', index: 3 },
    ]);
  });

  it('merges the accented and plain names of one letter', () => {
    expect(buildLibraryIndex(['Álbum', 'Alma'])).toEqual([{ letter: 'A', index: 0 }]);
  });

  it('gives one section to every non-Latin name', () => {
    expect(buildLibraryIndex(['Лучшие', '1989', 'Любовь'])).toEqual([{ letter: '#', index: 0 }]);
  });

  it('has nothing to index in an empty list', () => {
    expect(buildLibraryIndex([])).toEqual([]);
  });
});
