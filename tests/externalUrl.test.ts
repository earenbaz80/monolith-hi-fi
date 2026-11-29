import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// The Electron main process is plain CommonJS and cannot import the app's
// TypeScript modules, so the shared predicate is loaded the way it loads it.
const require = createRequire(import.meta.url);
const { isExternalizableUrl } = require('../electron/externalUrl.cjs');

describe('isExternalizableUrl', () => {
  it('hands over web addresses, https and http alike', () => {
    expect(isExternalizableUrl('https://letras.example/search?q=a')).toBe(true);
    expect(isExternalizableUrl('http://letras.example/watch?t=b')).toBe(true);
  });

  it('hands over app deep links, so the held Lyrics key reaches the app', () => {
    expect(isExternalizableUrl('spotify:search:Instant%20Crush')).toBe(true);
    expect(isExternalizableUrl('ytmusic://search?q=Instant%20Crush')).toBe(true);
    expect(isExternalizableUrl('deezer://www.deezer.com/search/Instant%20Crush')).toBe(true);
    expect(isExternalizableUrl('mailto:someone@example.com')).toBe(true);
  });

  it('refuses the schemes that would run code or read the disk', () => {
    expect(isExternalizableUrl('javascript:alert(1)')).toBe(false);
    expect(isExternalizableUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isExternalizableUrl('data:text/html,<b>x</b>')).toBe(false);
    expect(isExternalizableUrl('file:///home/edel/.bashrc')).toBe(false);
    expect(isExternalizableUrl('blob:https://letras.example/1234')).toBe(false);
  });

  it('refuses the window own protocol, which is the app itself', () => {
    expect(isExternalizableUrl('app://monolith/index.html')).toBe(false);
  });

  it('refuses text that is not a URL and empty input', () => {
    expect(isExternalizableUrl('letras app')).toBe(false);
    expect(isExternalizableUrl('')).toBe(false);
    expect(isExternalizableUrl(undefined as unknown as string)).toBe(false);
  });
});
