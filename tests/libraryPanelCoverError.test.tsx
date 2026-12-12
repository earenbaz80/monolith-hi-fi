// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LibraryPanel } from '../src/components/LibraryPanel';
import type { Track } from '../src/types/audio';

const track: Track = {
  id: 'track-1',
  indexLabel: '01',
  title: 'PLAY MUSIC',
  artist: 'BY NAME RAJ',
  album: 'MONOLITH SESSIONS',
  duration: 214,
  format: 'FLAC',
  sampleRate: '48 kHz',
  bitDepth: '24-bit',
  genre: 'Ambient Tech',
  notes: '',
  sourceType: 'synth',
  coverUrl: 'https://example.test/cover.jpg',
};

const noop = () => {};

/**
 * The row used to answer a failed cover lookup with nothing: the spinner stopped
 * and the track stayed as it was. The failure text now takes the readout slot of
 * the row, which is the same 10px line the format lived in, so the height of the
 * row does not move when the notice appears.
 */
function renderPanel(coverErrors: Record<string, string>, tracks: Track[] = [track]) {
  return render(
    <LibraryPanel
      tracks={tracks}
      playlists={[]}
      activePlaylistId="all"
      savedPlaylistId={null}
      recentHistory={[]}
      currentTrackId="track-1"
      isPlaying={false}
      favoriteIds={[]}
      downloadingCoverIds={new Set<string>()}
      coverErrors={coverErrors}
      onSelectTrack={noop}
      onSelectRecentTrack={noop}
      onClearRecentHistory={noop}
      onSelectPlaylist={noop}
      onCreatePlaylist={noop}
      onRenamePlaylist={noop}
      onSavePlaylist={noop}
      onDeletePlaylist={noop}
      onToggleTrackInPlaylist={noop}
      onFilesSelected={noop}
      onAddLibraryFolder={noop}
      onRemoveTrack={noop}
      onDownloadTrackCover={noop}
      onReplaceTrackCover={noop}
      onRestoreFileCover={async () => 'ok' as const}
      onUndoCoverChange={async () => 'ok' as const}
      onOpenTrackLyrics={noop}
      onPlayNext={noop}
      onAddToQueue={noop}
      importProgress={null}
      onCancelImport={noop}
      albumFocus={null}
      onClearAlbumFocus={noop}
    />
  );
}

describe('library row cover failure', () => {
  afterEach(cleanup);

  it('reports the failure in the row once the lookup comes back empty', () => {
    renderPanel({ 'track-1': 'No other cover found for this album' });
    const notice = screen.getByText('No other cover found for this album');
    expect(notice).toBeTruthy();
    // The readout slot is what it replaces: the format badge is gone, not added.
    expect(screen.queryByText('FLAC 48 kHz')).toBeNull();
  });

  it('keeps the row on the same line height: the notice sits inside the meta line', () => {
    renderPanel({ 'track-1': 'No other cover found for this album' });
    const notice = screen.getByText('No other cover found for this album');
    const line = notice.parentElement as HTMLElement;
    // text-xs on the line and text-[10px] on the notice: the same pair the format
    // readout used, so swapping one for the other cannot grow the row.
    expect(line.className).toContain('text-xs');
    expect(notice.className).toContain('text-[10px]');
    expect(notice.className).not.toContain('block');
  });

  it('leaves the format readout in place when there is no failure', () => {
    renderPanel({});
    expect(screen.getByText('FLAC 48 kHz')).toBeTruthy();
    expect(screen.queryByText('No other cover found for this album')).toBeNull();
  });
});

describe('album card subtitle', () => {
  afterEach(cleanup);

  it('names a record of mixed artists "Various artists"', () => {
    // Same folder and album, different track artists: a compilation.
    renderPanel({}, [
      { ...track, relativePath: 'Recopilatorio/01.flac' },
      { ...track, id: 'track-2', artist: 'OTHER ARTIST', relativePath: 'Recopilatorio/02.flac' },
    ]);
    // Second tab is Albums; the panel has no provider, so the strings are English.
    fireEvent.click(screen.getAllByRole('tab')[1]);
    expect(screen.getByText('Various artists')).toBeTruthy();
    expect(screen.queryByText('Unknown artist')).toBeNull();
  });
});
