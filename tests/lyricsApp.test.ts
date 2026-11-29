import { describe, expect, it } from 'vitest';
import { buildLyricsAppUrl, isLyricsAppTemplate } from '../src/services/lyricsApp';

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

  it('refuses an empty template and a non-http scheme', () => {
    expect(buildLyricsAppUrl('', target)).toBeNull();
    expect(buildLyricsAppUrl('   ', target)).toBeNull();
    expect(buildLyricsAppUrl('spotify:search:{title}', target)).toBeNull();
  });

  it('refuses text that is not a URL at all', () => {
    expect(buildLyricsAppUrl('letras app', target)).toBeNull();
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

  it('refuses a scheme the shell cannot open outside the window', () => {
    expect(isLyricsAppTemplate('spotify:search:{title}')).toBe(false);
    expect(isLyricsAppTemplate('file:///home/{artist}')).toBe(false);
  });

  it('refuses text, a bare host and an incomplete URL', () => {
    expect(isLyricsAppTemplate('letras app')).toBe(false);
    expect(isLyricsAppTemplate('letras.example')).toBe(false);
    expect(isLyricsAppTemplate('https://')).toBe(false);
    expect(isLyricsAppTemplate('{artist}{title}')).toBe(false);
  });
});
