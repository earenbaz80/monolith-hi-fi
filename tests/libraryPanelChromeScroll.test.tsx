// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LibraryPanel } from '../src/components/LibraryPanel';
import type { Track } from '../src/types/audio';

const noop = () => {};

function makeTrack(index: number): Track {
  return {
    id: `track-${index}`,
    indexLabel: String(index).padStart(2, '0'),
    title: `TRACK ${index}`,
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
}

const tracks = Array.from({ length: 12 }, (_, index) => makeTrack(index + 1));

function renderPanel() {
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
      coverErrors={{}}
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

/** The list is the only scroller the panel has. */
function scroller(): HTMLElement {
  const row = document.querySelector('.library-row');
  if (!row) throw new Error('the list did not draw a row');
  const box = row.closest('[class*="overflow-y-auto"]');
  if (!box) throw new Error('the list has no scroller');
  return box as HTMLElement;
}

/** The one bar the track, the chips and the search share. */
function bar(): HTMLElement {
  return screen.getByRole('tablist').parentElement?.parentElement as HTMLElement;
}

function scrollTo(top: number) {
  const box = scroller();
  box.scrollTop = top;
  fireEvent.scroll(box);
}

const chromeHidden = () => bar().className.includes('hidden');

/**
 * Scrolling down gives the rows the chrome above them: the bar with the track
 * and the chips, the recent strip and the search row. Scrolling up, or reaching
 * the top, brings them back. A view change starts from a shown bar, because the
 * bar is the only way back to the other views.
 */
describe('library chrome on scroll', () => {
  afterEach(cleanup);

  it('hides the bar on the way down and shows it on the way up', () => {
    renderPanel();
    expect(chromeHidden()).toBe(false);

    scrollTo(120);
    expect(chromeHidden()).toBe(true);

    scrollTo(200);
    expect(chromeHidden()).toBe(true);

    scrollTo(120);
    expect(chromeHidden()).toBe(false);
  });

  it('shows the bar again on reaching the top', () => {
    renderPanel();

    scrollTo(300);
    expect(chromeHidden()).toBe(true);

    scrollTo(0);
    expect(chromeHidden()).toBe(false);
  });

  it('starts a new view with the bar in place', () => {
    renderPanel();

    scrollTo(300);
    expect(chromeHidden()).toBe(true);

    fireEvent.click(screen.getByRole('tab', { name: 'Albums' }));
    expect(chromeHidden()).toBe(false);
  });
});
