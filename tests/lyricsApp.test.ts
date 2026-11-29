// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildLyricsAppUrl,
  defaultLyricsAppOpener,
  isLyricsAppTemplate,
  LYRICS_APP_PRESETS,
  openLyricsApp,
} from '../src/services/lyricsApp';

// The opener asks the runtime whether it is inside the Android/iOS build.
const capabilities = vi.hoisted(() => ({ native: false }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => capabilities.native },
}));

const target = { artist: 'Daft Punk', title: 'Instant Crush' };

describe('buildLyricsAppUrl', () => {
  it('fills both placeholders with the track, URL-encoded', () => {
    expect(buildLyricsAppUrl('https://letras.example/search?q={artist} {title}', target)).toBe(
      'https://letras.example/search?q=Daft%20Punk%20Instant%20Crush'
    );
  });

  it('accepts the placeholders in any case', () => {
    expect(buildLyricsAppUrl('https://x.example/{ARTIST}/{Title}', target)).toBe(
      'https://x.example/Daft%20Punk/Instant%20Crush'
    );
  });

  it('opens a template without placeholders as written', () => {
    expect(buildLyricsAppUrl(' https://letras.example ', target)).toBe('https://letras.example/');
  });

  it('refuses an empty template', () => {
    expect(buildLyricsAppUrl('', target)).toBeNull();
    expect(buildLyricsAppUrl('   ', target)).toBeNull();
  });

  it('refuses text that is not a URL at all', () => {
    expect(buildLyricsAppUrl('letras app', target)).toBeNull();
  });

  it('opens a native app deep link for the track', () => {
    expect(buildLyricsAppUrl('spotify:search:{artist}%20{title}', target)).toBe(
      'spotify:search:Daft%20Punk%20Instant%20Crush'
    );
    expect(buildLyricsAppUrl('ytmusic://search?q={title}', target)).toBe(
      'ytmusic://search?q=Instant%20Crush'
    );
  });

  it('refuses schemes that would run code or read the device', () => {
    expect(buildLyricsAppUrl('javascript:alert(1)', target)).toBeNull();
    expect(buildLyricsAppUrl('vbscript:msgbox({title})', target)).toBeNull();
    expect(buildLyricsAppUrl('data:text/html,{title}', target)).toBeNull();
    expect(buildLyricsAppUrl('file:///home/{artist}', target)).toBeNull();
  });
});

describe('isLyricsAppTemplate', () => {
  it('accepts an http(s) template with or without placeholders', () => {
    expect(isLyricsAppTemplate('https://letras.example/search?q={artist} {title}')).toBe(true);
    expect(isLyricsAppTemplate('http://letras.example')).toBe(true);
    expect(isLyricsAppTemplate('https://{artist}.example/{title}')).toBe(true);
  });

  it('accepts an empty value, which clears the setting', () => {
    expect(isLyricsAppTemplate('')).toBe(true);
    expect(isLyricsAppTemplate('   ')).toBe(true);
  });

  it('accepts a deep link, so the held key can open a native app', () => {
    expect(isLyricsAppTemplate('spotify:search:{title}')).toBe(true);
    expect(isLyricsAppTemplate('ytmusic://search?q={artist}')).toBe(true);
  });

  it('refuses a scheme that would run code or read the device', () => {
    expect(isLyricsAppTemplate('javascript:{title}')).toBe(false);
    expect(isLyricsAppTemplate('data:text/html,{title}')).toBe(false);
    expect(isLyricsAppTemplate('file:///home/{artist}')).toBe(false);
  });

  it('refuses text, a bare host and an incomplete URL', () => {
    expect(isLyricsAppTemplate('letras app')).toBe(false);
    expect(isLyricsAppTemplate('letras.example')).toBe(false);
    expect(isLyricsAppTemplate('https://')).toBe(false);
    expect(isLyricsAppTemplate('{artist}{title}')).toBe(false);
  });
});

describe('LYRICS_APP_PRESETS', () => {
  const preset = (id: string) => {
    const found = LYRICS_APP_PRESETS.find((entry) => entry.id === id);
    if (!found) throw new Error(`missing preset ${id}`);
    return found;
  };

  it('offers sites whose search URL the track fills in', () => {
    expect(buildLyricsAppUrl(preset('musixmatch').template, target)).toBe(
      'https://www.musixmatch.com/search?query=Daft%20Punk%20Instant%20Crush'
    );
    expect(buildLyricsAppUrl(preset('genius').template, target)).toBe(
      'https://genius.com/search?q=Daft%20Punk%20Instant%20Crush'
    );
  });

  it('passes the same validation Settings applies before saving', () => {
    for (const entry of LYRICS_APP_PRESETS) {
      expect(isLyricsAppTemplate(entry.template)).toBe(true);
    }
  });

  it('still expands to the site search now that deep links are allowed', () => {
    for (const entry of LYRICS_APP_PRESETS) {
      const url = buildLyricsAppUrl(entry.template, target);
      expect(url).toContain('Daft%20Punk%20Instant%20Crush');
      expect(url?.startsWith('https://')).toBe(true);
    }
  });
});

describe('openLyricsApp', () => {
  it('hands the filled URL to the opener', () => {
    const open = vi.fn();
    expect(openLyricsApp('https://letras.example/{title}', target, open)).toBe(true);
    expect(open).toHaveBeenCalledWith('https://letras.example/Instant%20Crush');
  });

  it('passes a deep link through unchanged, scheme included', () => {
    const open = vi.fn();
    expect(openLyricsApp('spotify:search:{artist}%20{title}', target, open)).toBe(true);
    expect(open).toHaveBeenCalledWith('spotify:search:Daft%20Punk%20Instant%20Crush');
  });

  it('opens nothing when the template is unusable', () => {
    const open = vi.fn();
    expect(openLyricsApp('javascript:alert(1)', target, open)).toBe(false);
    expect(openLyricsApp('   ', target, open)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});

describe('defaultLyricsAppOpener', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    capabilities.native = false;
  });

  it('opens a new tab in a browser', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    defaultLyricsAppOpener('https://letras.example/');
    expect(open).toHaveBeenCalledWith('https://letras.example/', '_blank', 'noopener,noreferrer');
  });

  it('navigates in the mobile shells, where window.open does nothing', () => {
    capabilities.native = true;
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const assign = vi.fn();
    vi.spyOn(window.location, 'assign').mockImplementation(assign);
    defaultLyricsAppOpener('spotify:search:Instant%20Crush');
    expect(assign).toHaveBeenCalledWith('spotify:search:Instant%20Crush');
    expect(open).not.toHaveBeenCalled();
  });
});
