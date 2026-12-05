import { APP_VERSION, APP_VERSION_CODE, DEFAULT_UPDATE_FEED_URL } from '../config/appInfo';

export type UpdateStatus = 'idle' | 'checking' | 'up-to-date' | 'available' | 'error';

export interface UpdateCheckResult {
  status: 'up-to-date' | 'available' | 'error';
  currentVersion: string;
  currentVersionCode: number;
  latestVersion?: string;
  latestVersionCode?: number;
  releaseDate?: string;
  notes?: string;
  downloadUrl?: string;
  sha256?: string;
  checkedAt: number;
  errorMessage?: string;
}

function parseSemverParts(raw: string): number[] {
  const cleaned = raw.trim().replace(/^v/i, '').split(/[-+]/)[0];
  return cleaned.split('.').map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) ? n : 0;
  });
}

/**
 * Returns > 0 if version a > version b, < 0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

/** The feed is data from the network: a bad field is ignored, never thrown. */
function positiveInteger(raw: unknown): number | undefined {
  const text = typeof raw === 'number' ? String(raw) : String(raw ?? '').trim();
  const value = Number.parseInt(text, 10);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** Only an https release page from the project's own host is ever opened. */
const ALLOWED_DOWNLOAD_HOSTS = ['github.com', 'objects.githubusercontent.com'];

function safeDownloadUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:') return undefined;
    if (!ALLOWED_DOWNLOAD_HOSTS.includes(url.hostname)) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function safeSha256(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}

function withCacheBuster(url: string): string {
  const trimmed = url.trim() || DEFAULT_UPDATE_FEED_URL;
  const sep = trimmed.includes('?') ? '&' : '?';
  return `${trimmed}${sep}_ts=${Date.now()}`;
}

export async function checkForAppUpdates(feedUrl?: string): Promise<UpdateCheckResult> {
  const checkedAt = Date.now();
  const targetUrl = withCacheBuster(feedUrl || DEFAULT_UPDATE_FEED_URL);

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(targetUrl, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      return {
        status: 'error',
        currentVersion: APP_VERSION,
        currentVersionCode: APP_VERSION_CODE,
        checkedAt,
        errorMessage: `HTTP ${res.status}`,
      };
    }

    const payload = (await res.json()) as {
      version?: string;
      tag_name?: string;
      releaseDate?: string;
      published_at?: string;
      notes?: string;
      body?: string;
      downloadUrl?: string;
      html_url?: string;
      /** APK-only fields: the web build ignores them. */
      android?: {
        versionCode?: number | string;
        downloadUrl?: string;
        sha256?: string;
      };
      versionCode?: number | string;
      sha256?: string;
    };

    const remoteVersionRaw = (payload.version ?? payload.tag_name ?? '').trim();
    if (!remoteVersionRaw) {
      return {
        status: 'error',
        currentVersion: APP_VERSION,
        currentVersionCode: APP_VERSION_CODE,
        checkedAt,
        errorMessage: 'Invalid manifest',
      };
    }

    const latestVersion = remoteVersionRaw.replace(/^v/i, '');
    const releaseDate = payload.releaseDate ?? payload.published_at?.slice(0, 10);
    const notes = (payload.notes ?? payload.body)?.trim();
    const latestVersionCode = positiveInteger(payload.android?.versionCode ?? payload.versionCode);
    const downloadUrl = safeDownloadUrl(
      payload.android?.downloadUrl ?? payload.downloadUrl ?? payload.html_url
    );
    const sha256 = safeSha256(payload.android?.sha256 ?? payload.sha256);

    // A released APK is upgraded by versionCode, so a rebuild that keeps the
    // version name still reaches the installed app. The version name stays as
    // the fallback for feeds without the Android block.
    const buildIsNewer =
      latestVersionCode !== undefined &&
      APP_VERSION_CODE > 0 &&
      latestVersionCode > APP_VERSION_CODE;
    const versionIsNewer = compareSemver(latestVersion, APP_VERSION) > 0;
    const isNewer = buildIsNewer || versionIsNewer;

    return {
      status: isNewer ? 'available' : 'up-to-date',
      currentVersion: APP_VERSION,
      currentVersionCode: APP_VERSION_CODE,
      latestVersion,
      latestVersionCode,
      releaseDate,
      notes,
      downloadUrl,
      sha256,
      checkedAt,
    };
  } catch (err) {
    return {
      status: 'error',
      currentVersion: APP_VERSION,
      currentVersionCode: APP_VERSION_CODE,
      checkedAt,
      errorMessage: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    window.clearTimeout(timer);
  }
}
