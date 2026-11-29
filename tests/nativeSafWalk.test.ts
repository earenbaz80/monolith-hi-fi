import { describe, expect, it, vi } from 'vitest';

// The walk is driven by the real plugin on Android; here the bridge is a stub
// so paging and the mount guard can be checked without a device.
const pages: (Record<string, unknown> | Error)[] = [];
const { pruneCacheMock } = vi.hoisted(() => ({ pruneCacheMock: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => 'android',
    isPluginAvailable: () => true,
    convertFileSrc: (path: string) => path,
  },
  registerPlugin: () => ({
    listFolder: vi.fn(async (options: { uri: string; offset?: number; limit?: number }) => {
      const page = pages.shift();
      if (page instanceof Error) throw page;
      return page ?? { uri: options.uri, total: 0, offset: options.offset ?? 0, entries: [] };
    }),
    pickFolder: vi.fn(),
    readFile: vi.fn(),
    readFileBase64: vi.fn(),
    releaseFolder: vi.fn(),
    pruneCache: pruneCacheMock,
  }),
}));

const { walkSafFolder, shouldPruneMissingTracks, pruneSafFileCache, SAF_CACHE_MAX_BYTES } =
  await import('../src/services/nativeSafFolder');

function entry(name: string) {
  return {
    documentId: `doc:${name}`,
    name,
    relativePath: name,
    size: 100,
    lastModified: 1,
    mimeType: 'audio/mpeg',
  };
}

describe('walkSafFolder', () => {
  it('pages the tree until the reported total is covered', async () => {
    pages.push(
      { uri: 'u', total: 3, offset: 0, entries: [entry('a.mp3'), entry('b.mp3')] },
      { uri: 'u', total: 3, offset: 2, entries: [entry('c.mp3')] }
    );
    const seen: string[] = [];
    const result = await walkSafFolder('u', {
      limit: 2,
      onPage: ([item]) => {
        seen.push(item.name);
      },
    });

    expect(result).toEqual({ total: 3, loaded: 3, complete: true });
    expect(seen).toEqual(['a.mp3', 'b.mp3', 'c.mp3']);
  });

  it('reports an incomplete walk instead of throwing when a page fails', async () => {
    pages.push(
      { uri: 'u', total: 5, offset: 0, entries: [entry('a.mp3'), entry('b.mp3')] },
      new Error('provider went away')
    );
    const result = await walkSafFolder('u', { limit: 2, onPage: () => {} });

    expect(result).toEqual({ total: 5, loaded: 2, complete: false });
  });
});

describe('shouldPruneMissingTracks', () => {
  it('never prunes when the walk did not finish', () => {
    expect(
      shouldPruneMissingTracks({ complete: false, listedFiles: 120, knownTracks: 400 })
    ).toBe(false);
  });

  it('treats an empty answer for a known folder as an unmounted card', () => {
    expect(shouldPruneMissingTracks({ complete: true, listedFiles: 0, knownTracks: 400 })).toBe(
      false
    );
  });

  it('prunes a complete walk, and an empty folder that never had tracks', () => {
    expect(shouldPruneMissingTracks({ complete: true, listedFiles: 380, knownTracks: 400 })).toBe(
      true
    );
    expect(shouldPruneMissingTracks({ complete: true, listedFiles: 0, knownTracks: 0 })).toBe(true);
  });
});

describe('pruneSafFileCache', () => {
  it('forwards the cap to the plugin and returns what it did', async () => {
    pruneCacheMock.mockResolvedValueOnce({ removed: 2, freed: 900, bytes: 100, kept: 1 });
    const result = await pruneSafFileCache(1024);

    expect(result).toEqual({ removed: 2, freed: 900, bytes: 100, kept: 1 });
    expect(pruneCacheMock).toHaveBeenCalledWith({ maxBytes: 1024 });
    expect(SAF_CACHE_MAX_BYTES).toBe(200 * 1024 * 1024);
  });

  it('uses the default cap when none is given', async () => {
    pruneCacheMock.mockResolvedValueOnce({ removed: 0, freed: 0, bytes: 0, kept: 0 });
    await pruneSafFileCache();

    expect(pruneCacheMock).toHaveBeenCalledWith({ maxBytes: SAF_CACHE_MAX_BYTES });
  });

  it('resolves null when the prune fails, so housekeeping never breaks a scan', async () => {
    pruneCacheMock.mockRejectedValueOnce(new Error('no dir'));
    await expect(pruneSafFileCache()).resolves.toBeNull();
  });
});
