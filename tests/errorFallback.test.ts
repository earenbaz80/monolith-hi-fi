// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildErrorFallbackText,
  getErrorFallbackText,
  loadErrorFallbackText,
} from '../src/i18n/errorFallback';

const LANGUAGE_STORAGE_KEY = 'monolith-lang-v1';

describe('buildErrorFallbackText', () => {
  it('keeps the strings it got and fills the rest with neutral copy', () => {
    const text = buildErrorFallbackText({ title: 'Titel weg' }, 'de');
    expect(text.title).toBe('Titel weg');
    expect(text.message).toBe(buildErrorFallbackText(undefined, 'de').message);
    expect(text.retry).toBe('Retry');
    expect(text.reload).toBe('Reload');
  });

  it('treats blank strings as missing', () => {
    const text = buildErrorFallbackText({ title: '   ', retry: '' }, 'de');
    expect(text.title).toBe('Interface stopped');
    expect(text.retry).toBe('Retry');
  });

  it('carries the direction of the language', () => {
    expect(buildErrorFallbackText(undefined, 'ar').dir).toBe('rtl');
    expect(buildErrorFallbackText(undefined, 'de').dir).toBe('ltr');
  });
});

describe('error boundary text from the persisted locale', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses neutral copy until a non-bundled locale chunk is in memory', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'ja');
    const text = getErrorFallbackText();
    expect(text.title).toBe('Interface stopped');
    expect(text.lang).toBe('ja');
  });

  it('resolves the saved language from its translation file', async () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'ar');
    const text = await loadErrorFallbackText();
    expect(text.title).toBe('توقف العرض');
    expect(text.retry).toBe('إعادة المحاولة');
    expect(text.dir).toBe('rtl');
  });

  it('answers synchronously once that locale was loaded', async () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'ko');
    await loadErrorFallbackText();
    expect(getErrorFallbackText().title).toBe('인터페이스가 멈췄습니다');
  });

  it('serves Spanish immediately, since it ships in the bundle', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'es');
    expect(getErrorFallbackText().title).toBe('La interfaz se detuvo');
    expect(getErrorFallbackText().reload).toBe('Recargar');
  });

  it('falls back to the browser language when the stored code is unknown', async () => {
    vi.stubGlobal('navigator', { language: 'es-ES' });
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'xx');
    const text = await loadErrorFallbackText();
    expect(text.lang).toBe('es');
    expect(text.title).toBe('La interfaz se detuvo');
  });
});
