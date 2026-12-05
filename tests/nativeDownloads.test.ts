import { describe, expect, it } from 'vitest';
import {
  classifyDownloadFailure,
  DOWNLOAD_CHUNK_BYTES,
  saveBlobWithBridge,
  type DownloadBridge,
} from '../src/services/nativeDownloads';

/**
 * The bridge the Android shell injects, recorded: the native side appends what
 * it is given in call order, so what matters here is the order, the size of each
 * chunk and what happens when one is refused.
 */
function fakeBridge(
  options: { failAppendAt?: number; failBegin?: string; finishResult?: string } = {}
) {
  const calls: string[] = [];
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let appends = 0;
  let cancelled = false;

  const bridge: DownloadBridge = {
    begin(name, mimeType) {
      calls.push(`begin:${name}:${mimeType}`);
      return options.failBegin ?? '';
    },
    append(base64) {
      calls.push('append');
      if (options.failAppendAt === appends) return 'E_WRITE';
      appends += 1;
      const binary = atob(base64);
      chunks.push(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
      return '';
    },
    finish() {
      calls.push('finish');
      return options.finishResult ?? 'ok|Download/monolith-library.json';
    },
    cancel() {
      calls.push('cancel');
      cancelled = true;
      return 'ok|cancelado';
    },
  };

  return {
    bridge,
    calls,
    chunks,
    isCancelled: () => cancelled,
  };
}

/** Bytes with no runs, so a chunk taken from the wrong offset cannot pass. */
function sampleBytes(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) bytes[index] = index % 251;
  return bytes;
}

describe('saveBlobWithBridge', () => {
  it('sends the chunks in order, the last one carrying the remainder', async () => {
    const bytes = sampleBytes(DOWNLOAD_CHUNK_BYTES * 2 + 17);
    const fake = fakeBridge();

    const path = await saveBlobWithBridge(
      fake.bridge,
      new Blob([bytes], { type: 'application/json' }),
      'monolith-library-2026-12-05.json'
    );

    expect(path).toBe('Download/monolith-library.json');
    expect(fake.calls[0]).toBe(
      'begin:monolith-library-2026-12-05.json:application/json'
    );
    expect(fake.calls.at(-1)).toBe('finish');
    expect(fake.calls.filter((call) => call === 'append')).toHaveLength(3);
    expect(fake.isCancelled()).toBe(false);

    expect(fake.chunks.map((chunk) => chunk.length)).toEqual([
      DOWNLOAD_CHUNK_BYTES,
      DOWNLOAD_CHUNK_BYTES,
      17,
    ]);

    const sent = new Uint8Array(fake.chunks.reduce((total, chunk) => total + chunk.length, 0));
    let offset = 0;
    for (const chunk of fake.chunks) {
      sent.set(chunk, offset);
      offset += chunk.length;
    }
    expect(sent).toEqual(bytes);
  });

  it('sends one chunk when the file fits in one', async () => {
    const bytes = sampleBytes(1024);
    const fake = fakeBridge();

    await saveBlobWithBridge(fake.bridge, new Blob([bytes]), 'monolith-library.json');

    expect(fake.chunks).toHaveLength(1);
    expect(fake.chunks[0]).toEqual(bytes);
    // A blob without a type still gets a mime type the phone can file.
    expect(fake.calls[0]).toBe('begin:monolith-library.json:application/octet-stream');
  });

  it('cancels the download and stops sending when a chunk is refused', async () => {
    const bytes = sampleBytes(DOWNLOAD_CHUNK_BYTES * 3);
    const fake = fakeBridge({ failAppendAt: 1 });

    await expect(
      saveBlobWithBridge(fake.bridge, new Blob([bytes]), 'monolith-library.json')
    ).rejects.toThrow('E_WRITE');

    expect(fake.isCancelled()).toBe(true);
    expect(fake.calls).toContain('cancel');
    expect(fake.calls).not.toContain('finish');
    expect(fake.chunks).toHaveLength(1);
  });

  it('reports the native code when the file cannot be opened', async () => {
    const fake = fakeBridge({ failBegin: 'E_CREATE' });

    await expect(
      saveBlobWithBridge(fake.bridge, new Blob([sampleBytes(10)]), 'monolith-library.json')
    ).rejects.toThrow('E_CREATE');

    expect(fake.calls.some((call) => call === 'append')).toBe(false);
    expect(fake.calls.some((call) => call === 'finish')).toBe(false);
  });

  it('fails instead of reporting a file when the native side does not close it', async () => {
    const fake = fakeBridge({ finishResult: 'error|E_PUBLISH' });

    await expect(
      saveBlobWithBridge(fake.bridge, new Blob([sampleBytes(10)]), 'monolith-library.json')
    ).rejects.toThrow('E_PUBLISH');
  });
});

describe('classifyDownloadFailure', () => {
  it('reads the codes of a write that broke after the file was opened', () => {
    for (const code of ['E_WRITE', 'E_CLOSE', 'E_PUBLISH']) {
      expect(classifyDownloadFailure(new Error(code))).toBe('write');
    }
  });

  it('treats everything else as a save that never started', () => {
    for (const code of ['E_CREATE', 'E_OPEN', 'E_NAME', 'E_DIR', 'E_STORAGE', 'E_UNKNOWN']) {
      expect(classifyDownloadFailure(new Error(code))).toBe('unavailable');
    }
    expect(classifyDownloadFailure(new Error('native download bridge unavailable'))).toBe(
      'unavailable'
    );
    expect(classifyDownloadFailure('E_DATA')).toBe('unavailable');
  });
});
