import { APP_VERSION, DEFAULT_UPDATE_FEED_URL } from '../config/appInfo';

export type UpdateStatus = 'idle' | 'checking' | 'up-to-date' | 'available' | 'error';

export interface UpdateCheckResult {
  status: 'up-to-date' | 'available' | 'error';
  currentVersion: string;
  latestVersion?: string;
  releaseDate?: string;
  notes?: string;
  downloadUrl?: string;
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
    };

    const remoteVersionRaw = (payload.version ?? payload.tag_name ?? '').trim();
    if (!remoteVersionRaw) {
      return {
        status: 'error',
        currentVersion: APP_VERSION,
        checkedAt,
        errorMessage: 'Invalid manifest',
      };
    }

    const latestVersion = remoteVersionRaw.replace(/^v/i, '');
    const releaseDate = payload.releaseDate ?? payload.published_at?.slice(0, 10);
    const notes = (payload.notes ?? payload.body)?.trim();
    const downloadUrl = payload.downloadUrl ?? payload.html_url;

    const isNewer = compareSemver(latestVersion, APP_VERSION) > 0;
    return {
      status: isNewer ? 'available' : 'up-to-date',
      currentVersion: APP_VERSION,
      latestVersion,
      releaseDate,
      notes,
      downloadUrl,
      checkedAt,
    };
  } catch (err) {
    return {
      status: 'error',
      currentVersion: APP_VERSION,
      checkedAt,
      errorMessage: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    window.clearTimeout(timer);
  }
}
