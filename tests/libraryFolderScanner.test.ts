import { describe, expect, it } from 'vitest';
import {
  collectFilesFromDirectoryHandle,
  indexAudioFilesByPath,
  isAudioFile,
  isPlaylistFile,
  supportsDirectoryPicker,
} from '../src/services/libraryFolderScanner';

describe('supportsDirectoryPicker', () => {
  it('refuses the picker on Android, where it is a stub that answers AbortError', () => {
    expect(supportsDirectoryPicker('android')).toBe(false);
  });

  it('keeps the real picker everywhere else', () => {
    expect(supportsDirectoryPicker('web')).toBe(true);
    expect(supportsDirectoryPicker('ios')).toBe(true);
  });
});

type FakeFile = { kind: 'file'; name: string; getFile: () => Promise<File> };
type FakeDir = { kind: 'directory'; name: string; values: () => AsyncIterable<FakeFile | FakeDir> };

function fileHandle(name: string, content = 'audio-bytes'): FakeFile {
  return {
    kind: 'file',
    name,
    getFile: async () => new File([content], name),
  };
}

function dirHandle(name: string, children: (FakeFile | FakeDir)[]): FakeDir {
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const child of children) yield child;
    },
  };
}

const asDirectoryHandle = (dir: FakeDir) => dir as unknown as FileSystemDirectoryHandle;

describe('collectFilesFromDirectoryHandle', () => {
  it('walks subfolders and keeps relative paths for audio and lrc files', async () => {
    const root = dirHandle('Mi Musica', [
      fileHandle('01 Portada.wav'),
      fileHandle('01 Portada.lrc'),
      fileHandle('notas.txt'),
      dirHandle('Album', [
        fileHandle('02 Segunda.flac'),
        dirHandle('Extras', [fileHandle('03 Tercera.mp3')]),
      ]),
    ]);

    const scanned = await collectFilesFromDirectoryHandle(asDirectoryHandle(root), true);

    expect(scanned.files.map((file) => file.name)).toEqual([
      '01 Portada.wav',
      '01 Portada.lrc',
      '02 Segunda.flac',
      '03 Tercera.mp3',
    ]);
    expect(scanned.files.map((file) => scanned.relativePaths.get(file))).toEqual([
      '01 Portada.wav',
      '01 Portada.lrc',
      'Album/02 Segunda.flac',
      'Album/Extras/03 Tercera.mp3',
    ]);
  });

  it('stays on the top level when subfolders are not requested', async () => {
    const root = dirHandle('Mi Musica', [
      fileHandle('a.wav'),
      dirHandle('Album', [fileHandle('b.wav')]),
    ]);

    const scanned = await collectFilesFromDirectoryHandle(asDirectoryHandle(root), false);

    expect(scanned.files.map((file) => file.name)).toEqual(['a.wav']);
    expect(scanned.relativePaths.get(scanned.files[0])).toBe('a.wav');
  });

  it('skips files that are neither audio nor lyrics', async () => {
    const root = dirHandle('Mixto', [
      fileHandle('cover.jpg'),
      fileHandle('playlist.m3u'),
      fileHandle('sin-extension'),
      fileHandle('cancion.ogg'),
    ]);

    const scanned = await collectFilesFromDirectoryHandle(asDirectoryHandle(root), true);

    expect(scanned.files.map((file) => file.name)).toEqual(['cancion.ogg']);
  });

  it('survives a directory without an async iterator', async () => {
    const root = { kind: 'directory', name: 'Vacio' } as unknown as FileSystemDirectoryHandle;

    await expect(collectFilesFromDirectoryHandle(root, true)).resolves.toEqual({
      files: [],
      relativePaths: new Map(),
    });
  });
});

describe('isAudioFile', () => {
  it('drops playlists even when the platform calls them audio', () => {
    // Android reports these three as audio/x-mpegurl and audio/x-scpls, which is
    // how they used to enter the library as three-minute tracks.
    expect(isAudioFile(new File(['#EXTM3U'], 'lista.m3u', { type: 'audio/x-mpegurl' }))).toBe(false);
    expect(isAudioFile(new File(['#EXTM3U'], 'lista.m3u8', { type: 'audio/x-mpegurl' }))).toBe(
      false
    );
    expect(isAudioFile(new File(['[playlist]'], 'lista.pls', { type: 'audio/x-scpls' }))).toBe(
      false
    );
    expect(isPlaylistFile('Lista.M3U')).toBe(true);
  });

  it('keeps audio by mime type or extension', () => {
    expect(isAudioFile(new File(['x'], 'tema.mp3', { type: 'audio/mpeg' }))).toBe(true);
    expect(isAudioFile(new File(['x'], 'tema.flac', { type: '' }))).toBe(true);
    expect(isAudioFile(new File(['x'], 'notas.txt', { type: 'text/plain' }))).toBe(false);
  });
});

describe('indexAudioFilesByPath', () => {
  it('indexes audio files by normalized relative path', async () => {
    const root = dirHandle('Mi Musica', [
      fileHandle('Uno.WAV'),
      fileHandle('texto.txt'),
      dirHandle('Sub Carpeta', [fileHandle('Dos Opus.opus')]),
    ]);

    const index = await indexAudioFilesByPath(asDirectoryHandle(root), true);

    expect([...index.keys()]).toEqual(['uno.wav', 'sub carpeta/dos opus.opus']);
    expect(index.get('sub carpeta/dos opus.opus')?.name).toBe('Dos Opus.opus');
  });
});
