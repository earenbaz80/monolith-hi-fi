/**
 * Version rules shared by scripts/check-versions.mjs (the checker) and
 * scripts/bump-version.mjs (the writer), so the two cannot drift apart: a bump
 * the checker would reject never happens.
 */

/**
 * Semantic version, as semver.org defines it: MAJOR.MINOR.PATCH, each without
 * leading zeros, plus optional pre-release (-rc.1) and build metadata (+5).
 */
export const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** Build number: App Store Connect and Play require a positive integer. */
export const POSITIVE_INTEGER = /^\d+$/;

export function isValidVersion(value) {
  return SEMVER.test(String(value).trim());
}

export function isValidBuild(value) {
  const text = String(value).trim();
  return POSITIVE_INTEGER.test(text) && Number(text) >= 1;
}
