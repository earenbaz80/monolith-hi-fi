// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { QueuePanel } from '../src/components/QueuePanel';
import type { Track } from '../src/types/audio';

const noop = () => {};

function longQueue(count: number): Track[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `t-${index}`,
    indexLabel: String(index + 1),
    title: `Song ${index}`,
    artist: 'Artist',
    album: 'Album',
    duration: 200,
    format: 'FLAC',
    sampleRate: '44.1 kHz',
    bitDepth: '16-bit',
    genre: 'Rock',
    notes: '',
    sourceType: 'file' as const,
  }));
}

describe('QueuePanel', () => {
  afterEach(cleanup);

  it('mounts only the rows around the viewport of a long queue', () => {
    const queue = longQueue(1000);
    const { container } = render(
      <QueuePanel
        isOpen
        onClose={noop}
        queue={queue}
        currentTrackId="t-0"
        isPlaying={false}
        onSelectTrack={noop}
        onMove={noop}
        onRemove={noop}
        sleepTimer="off"
        sleepTimerStartedAt={null}
      />
    );

    const rows = container.querySelectorAll('li[data-row-index]');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(queue.length);
    expect(rows.length).toBeLessThanOrEqual(30);
  });
});
