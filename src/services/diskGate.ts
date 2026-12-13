/**
 * Disk work the page is doing right now.
 *
 * A cover write that lands while a file is read, or while a scan writes its
 * batches, keeps the disk busy enough to hold the page for most of a second.
 * The writers ask these flags before they write; the readers keep them up to
 * date.
 */
let readsInFlight = 0;
let libraryScan = false;

export function beginFileRead(): void {
  readsInFlight += 1;
}

export function endFileRead(): void {
  readsInFlight = Math.max(0, readsInFlight - 1);
}

export function fileReadsInFlight(): boolean {
  return readsInFlight > 0;
}

/** A scan is listing, reading and writing its batches. */
export function setLibraryScanActive(active: boolean): void {
  libraryScan = active;
}

export function libraryScanActive(): boolean {
  return libraryScan;
}
