/**
 * Names that taggers write where an artist or an album should be. They name a
 * container, not a record: every track of a compilation carries the same one,
 * so two tracks that share it are not the same artist or the same album.
 *
 * The lists hold the names in the languages the app speaks, because the tag
 * comes from the file and not from the interface.
 */

/** Lowercase, without accents or dots, spaces collapsed: "V.A." is "va". */
function normalizeName(name?: string): string {
  return (name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const GENERIC_ARTIST_NAMES = [
  // No name at all.
  '',
  // English.
  'various artists',
  'various',
  'va',
  'v a',
  'sampler',
  'unknown',
  'unknown artist',
  // Spanish and Portuguese.
  'varios artistas',
  'varios interpretes',
  'artistas varios',
  'varios',
  'archivo local',
  'desconocido',
  'desconocida',
  // French.
  'artistes divers',
  'artistes varies',
  'divers',
  // Italian.
  'artisti vari',
  'vari',
  // German.
  'verschiedene interpreten',
  'verschiedene kunstler',
  'verschiedene',
  // Russian.
  'разные исполнители',
  'сборник',
  // Japanese, Korean, Chinese, Arabic and Hindi.
  '複数のアーティスト',
  '여러 아티스트',
  '多位艺术家',
  'فنانون متنوعون',
  'विभिन्न कलाकार',
];

const GENERIC_ALBUM_NAMES = [
  '',
  'unknown album',
  'desconocido',
  'album desconocido',
  'memoria android',
  'singles',
  'album inconnu',
  'album sconosciuto',
  'album desconhecido',
  'unbekanntes album',
];

const GENERIC_ARTISTS = new Set(GENERIC_ARTIST_NAMES.map(normalizeName));
const GENERIC_ALBUMS = new Set(GENERIC_ALBUM_NAMES.map(normalizeName));

/** True when the artist tag names a container instead of an artist. */
export function isGenericArtist(artist?: string): boolean {
  return GENERIC_ARTISTS.has(normalizeName(artist));
}

/** True when the album tag names a placeholder instead of an album. */
export function isGenericAlbum(album?: string): boolean {
  return GENERIC_ALBUMS.has(normalizeName(album));
}
