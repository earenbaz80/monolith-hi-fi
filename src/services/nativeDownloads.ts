import { isCapacitorNative } from '../utils/platform';

/**
 * Saving a file into the phone's Downloads folder.
 *
 * Android has no downloader for a blob: DownloadListener cannot read one (its
 * bytes live inside the page) and DownloadManager only accepts a remote
 * address, so an `<a download>` click on a blob URL is dropped and the export
 * appears to do nothing. The native DownloadBridge writes the bytes instead.
 * A JavascriptInterface only takes text, so the blob travels as base64 in
 * chunks: a library backup is tens of megabytes, and handing it over as one
 * string would be several copies of that in memory at once.
 */

export interface DownloadBridge {
  begin(name: string, mimeType: string): string;
  append(base64: string): string;
  finish(): string;
  cancel(): string;
}

/** ~256 KiB per call: fast enough, small enough that neither side holds it all. */
export const DOWNLOAD_CHUNK_BYTES = 192 * 1024;

/**
 * Why a save failed, in words the panel can translate. The native side answers
 * with codes only (`E_WRITE`, `E_PUBLISH`, …) so no sentence in one language
 * ends up inside the APK.
 */
export type DownloadFailure = 'unavailable' | 'write';

/** Codes for a write that broke after the file had been opened. */
const WRITE_CODES = ['E_WRITE', 'E_CLOSE', 'E_PUBLISH'];

/** Maps a native failure (or a missing bridge) to the panel's failure kind. */
export function classifyDownloadFailure(error: unknown): DownloadFailure {
  const code = error instanceof Error ? error.message : String(error);
  return WRITE_CODES.includes(code) ? 'write' : 'unavailable';
}

/**
 * The bridge, when the page runs inside the Android shell. Null everywhere
 * else, where the browser downloads the anchor by itself.
 */
export function nativeDownloadBridge(): DownloadBridge | null {
  if (!isCapacitorNative()) return null;
  const bridge = (window as unknown as { MonolithDownloads?: Partial<DownloadBridge> })
    .MonolithDownloads;
  if (
    !bridge ||
    typeof bridge.begin !== 'function' ||
    typeof bridge.append !== 'function' ||
    typeof bridge.finish !== 'function' ||
    typeof bridge.cancel !== 'function'
  ) {
    return null;
  }
  return bridge as DownloadBridge;
}

function toBase64(bytes: Uint8Array): string {
  // String.fromCharCode takes a bounded argument list, so the chunk is walked.
  const step = 8192;
  let binary = '';
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

/**
 * Streams `blob` through `bridge` and returns the path it landed on. Rejects
 * with the native message when the write fails, so the caller can show an error
 * instead of a file name that never existed. Chunks go in order and the last
 * one carries the remainder, which is what the native side appends blindly.
 */
export async function saveBlobWithBridge(
  bridge: DownloadBridge,
  blob: Blob,
  fileName: string
): Promise<string> {
  // A blob type can arrive as `application/json;charset=utf-8`, and MediaStore
  // only files the bare type: the parameters go before the bridge sees them.
  const mimeType = blob.type.split(';')[0].trim();
  const refused = bridge.begin(fileName, mimeType || 'application/octet-stream');
  if (refused) throw new Error(refused);

  try {
    for (let offset = 0; offset < blob.size; offset += DOWNLOAD_CHUNK_BYTES) {
      const chunk = await blob.slice(offset, offset + DOWNLOAD_CHUNK_BYTES).arrayBuffer();
      const failed = bridge.append(toBase64(new Uint8Array(chunk)));
      if (failed) throw new Error(failed);
    }
  } catch (error) {
    // Removes the half-written file the entry would otherwise leave behind.
    bridge.cancel();
    throw error;
  }

  const result = bridge.finish();
  if (result.startsWith('ok|')) return result.slice(3);
  throw new Error(result.replace(/^error\|/, '') || 'E_UNKNOWN');
}

/**
 * Saves `blob` as `fileName` in Downloads through the bridge the shell injects.
 * Throws when the shell has none, which the caller reports instead of falling
 * back to a click the WebView would drop.
 */
export async function saveBlobInDownloads(blob: Blob, fileName: string): Promise<string> {
  const bridge = nativeDownloadBridge();
  if (!bridge) throw new Error('native download bridge unavailable');
  return saveBlobWithBridge(bridge, blob, fileName);
}
