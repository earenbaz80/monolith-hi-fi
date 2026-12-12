// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadCoverBlob } from '../src/services/mediaLookup';
import { hasLocalTrackCover, saveLocalTrackCover } from '../src/services/localLibraryDb';
import { persistCoverBlob } from '../src/services/coverStore';

vi.mock('../src/services/localLibraryDb', () => ({
  coverKeyFor: vi.fn(async () => 'key-1'),
  hasLocalTrackCover: vi.fn(async () => false),
  saveLocalTrackCover: vi.fn(async () => true),
}));

const hasMock = vi.mocked(hasLocalTrackCover);
const saveMock = vi.mocked(saveLocalTrackCover);

function respond(blob: Blob, contentType = 'image/jpeg', ok = true): Response {
  return {
    ok,
    headers: new Headers({ 'content-type': contentType }),
    blob: async () => blob,
  } as unknown as Response;
}

const coverBytes = new Blob([new Uint8Array(2048)], { type: 'image/jpeg' });

describe('downloadCoverBlob', () => {
  beforeEach(() => {
    saveMock.mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => respond(coverBytes)));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the bytes of an image response', async () => {
    await expect(downloadCoverBlob('https://example.test/cover.jpg')).resolves.toBe(coverBytes);
  });

  it('never fetches a URL that is not remote (blob, data or relative)', async () => {
    const fetchMock = vi.mocked(fetch);
    expect(await downloadCoverBlob('blob:http://127.0.0.1/abc')).toBeNull();
    expect(await downloadCoverBlob('/assets/cover.jpg')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a response that is not an image', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(coverBytes, 'text/html')));
    expect(await downloadCoverBlob('https://example.test/page')).toBeNull();
  });

  it('refuses empty or oversized images', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(new Blob([]))));
    expect(await downloadCoverBlob('https://example.test/empty.jpg')).toBeNull();

    const huge = { size: 9 * 1024 * 1024 } as unknown as Blob;
    vi.stubGlobal('fetch', vi.fn(async () => respond(huge)));
    expect(await downloadCoverBlob('https://example.test/huge.jpg')).toBeNull();
  });

  it('returns null when the host answers with an error or the network fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(coverBytes, 'image/jpeg', false)));
    expect(await downloadCoverBlob('https://example.test/404.jpg')).toBeNull();

    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    expect(await downloadCoverBlob('https://example.test/offline.jpg')).toBeNull();
  });
});

describe('persistCoverBlob', () => {
  beforeEach(() => {
    hasMock.mockClear();
    hasMock.mockResolvedValue(false);
    saveMock.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stores the downloaded bytes for the track and names them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(coverBytes)));
    await expect(persistCoverBlob('local-1', 'https://example.test/cover.jpg')).resolves.toBe(
      'key-1'
    );
    expect(saveMock).toHaveBeenCalledWith('local-1', coverBytes);
  });

  it('does not download again when the row already shows this picture', async () => {
    const fetchMock = vi.fn(async () => respond(coverBytes));
    vi.stubGlobal('fetch', fetchMock);
    hasMock.mockResolvedValue(true);

    await expect(
      persistCoverBlob('local-1', 'https://example.test/cover.jpg', { keep: true })
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
  });

  it('stores the download even when the row already holds other bytes', async () => {
    // The bytes already there belong to the art inside the file, not to this
    // picture: keeping them would make the row claim a picture it does not show.
    vi.stubGlobal('fetch', vi.fn(async () => respond(coverBytes)));
    hasMock.mockResolvedValue(true);

    await expect(
      persistCoverBlob('local-1', 'https://example.test/cover.jpg', { keep: false })
    ).resolves.toBe('key-1');
    expect(saveMock).toHaveBeenCalledWith('local-1', coverBytes);
  });

  it('overwrites the stored bytes when the cover is being replaced', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(coverBytes)));
    hasMock.mockResolvedValue(true);

    await expect(
      persistCoverBlob('local-1', 'https://example.test/other.jpg', { replace: true })
    ).resolves.toBe('key-1');
    expect(saveMock).toHaveBeenCalledWith('local-1', coverBytes);
  });

  it('writes nothing when the download fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    await expect(persistCoverBlob('local-1', 'https://example.test/cover.jpg')).resolves.toBeNull();
    expect(saveMock).not.toHaveBeenCalled();
  });
});
