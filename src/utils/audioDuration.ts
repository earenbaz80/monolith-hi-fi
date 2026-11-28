/**
 * Reads a file's duration by letting a detached media element load the
 * metadata. The caller owns `objectUrl`: this never revokes it, so the same URL
 * can stay attached to the track. Resolves null when the browser cannot read the
 * header (corrupt file, unsupported codec) or after the timeout.
 */
export function probeAudioDuration(objectUrl: string, timeoutMs = 5000): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    let audio: HTMLAudioElement | null = null;

    const finish = (duration: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (audio) {
        audio.removeEventListener('loadedmetadata', handleLoaded);
        audio.removeEventListener('error', handleError);
        audio.src = '';
        audio = null;
      }
      resolve(duration);
    };

    const handleLoaded = () => {
      const duration = audio && isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null;
      finish(duration);
    };
    const handleError = () => finish(null);
    const timer = window.setTimeout(() => finish(null), timeoutMs);

    try {
      audio = new Audio(objectUrl);
      audio.addEventListener('loadedmetadata', handleLoaded);
      audio.addEventListener('error', handleError);
    } catch {
      finish(null);
    }
  });
}
