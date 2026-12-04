// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CyberOledScreen } from '../src/components/CyberOledScreen';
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
};

// The component reads its strings from the i18n context, whose default value is
// the English bundle: this is the label the button carries when it is rendered.
const openLabel = 'Open in the lyrics app';

/** The OLED with the lyrics panel open on a track that has no built-in lyrics. */
function renderPanel(onOpenLyricsApp?: () => void) {
  return render(
    <CyberOledScreen
      track={track}
      queueTracks={[track]}
      libraryTracks={[track]}
      isPlaying={false}
      currentTime={0}
      duration={track.duration}
      gainMode="HIGH"
      pureDirect={false}
      analogWarmth={false}
      autoGain={false}
      autoGainTrimDb={0}
      actualSampleRate={48000}
      requestedSampleRate={48000}
      outputLabel={null}
      rateChangePending={false}
      showLyrics
      lyricsLoading={false}
      lyricsError={null}
      coverLoading={false}
      coverError={null}
      onSeek={() => {}}
      onToggleLyrics={() => {}}
      onDownloadCover={() => {}}
      onSearchLyrics={() => {}}
      onOpenLyricsApp={onOpenLyricsApp}
      onSelectTrack={() => {}}
      onStepTrack={() => {}}
      onOpenAlbum={() => {}}
    />
  );
}

describe('OLED lyrics panel with no lyrics', () => {
  afterEach(cleanup);

  it('renders the manual search form and no lyrics-app button when nothing is configured', () => {
    renderPanel();
    // The empty state is really on screen: the artist/title search form is up.
    expect(screen.getByLabelText('Artist')).toBeTruthy();
    expect(screen.getByLabelText('Song title')).toBeTruthy();
    expect(screen.queryByRole('button', { name: openLabel })).toBeNull();
  });

  it('shows the lyrics-app button when one is configured, and calls its handler', () => {
    const onOpenLyricsApp = vi.fn();
    renderPanel(onOpenLyricsApp);

    const button = screen.getByRole('button', { name: openLabel });
    expect(onOpenLyricsApp).not.toHaveBeenCalled();

    fireEvent.click(button);
    expect(onOpenLyricsApp).toHaveBeenCalledTimes(1);
  });
});
