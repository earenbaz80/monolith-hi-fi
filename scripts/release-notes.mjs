/**
 * The one rule for the feed's `notes` field.
 *
 * public/version.json carries the release notes flattened so the in-app update
 * panel shows one paragraph: every non-empty line of
 * docs/release-notes-<version>-android.md, trimmed, joined by a single space.
 *
 * check-draft, set-build and release-status all import it, so the feed can only
 * be written and checked one way.
 */
export function flattenReleaseNotes(markdown) {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');
}
