/**
 * A–Z index of a sorted list: the first item of each letter, so a rail can jump
 * straight to it. Items that do not start with a Latin letter share '#'.
 */
export interface LibraryIndexSection {
  letter: string;
  /** Position of the first item of this letter in the list. */
  index: number;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Letter a name files under: its first character without accents. */
export function indexLetterOf(text: string): string {
  // Only the first character decides the letter. Normalizing the whole title
  // costs tens of microseconds, and the rail asks once per row of a library
  // that can hold fourteen thousand of them.
  const firstChar = text.trim().charAt(0);
  if (!firstChar) return '#';
  const first = firstChar
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  return first && LETTERS.includes(first) ? first : '#';
}

export function buildLibraryIndex(names: readonly string[]): LibraryIndexSection[] {
  const seen = new Set<string>();
  const sections: LibraryIndexSection[] = [];
  names.forEach((name, index) => {
    const letter = indexLetterOf(name);
    if (seen.has(letter)) return;
    seen.add(letter);
    sections.push({ letter, index });
  });
  return sections;
}
