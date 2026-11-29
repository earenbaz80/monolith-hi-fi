/**
 * Which URLs the desktop window hands to the system instead of showing them.
 *
 * The renderer offers its third-party lyrics app as an http(s) address or as an
 * app deep link (`spotify:...`), so both have to leave the window. What must not
 * leave it are the schemes that run code or reach the disk: the renderer
 * already refuses them, and this is the second line of defence.
 */
const BLOCKED_SCHEMES = new Set([
  'javascript',
  'vbscript',
  'data',
  'file',
  'blob',
  'filesystem',
  'about',
  'chrome',
  'chrome-extension',
  // The window's own protocol: it is the app, not something to hand over.
  'app',
]);

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*$/;

/** True when `url` can be passed to shell.openExternal. */
function isExternalizableUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme === 'http' || scheme === 'https') return true;
  if (!SCHEME_PATTERN.test(scheme)) return false;
  return !BLOCKED_SCHEMES.has(scheme);
}

module.exports = { isExternalizableUrl, BLOCKED_SCHEMES };
