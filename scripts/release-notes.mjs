/**
 * The one rule for the feed's `notes` field.
 *
 * public/version.json carries the release notes flattened so the in-app update
 * panel shows one paragraph: every non-empty line of
 * docs/release-notes-<version>-android.md, trimmed, joined by a single space.
 *
 * The rule was copied in check-draft, set-build and release-status. A copy that
 * drifts writes a feed the other two reject, so all three import it from here.
 */
export function flattenReleaseNotes(markdown) {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');
}
