import type {CapacitorConfig} from '@capacitor/cli';

/**
 * Native shells for Android and iOS.
 *
 * `webDir` points at the Vite production build, so the native projects always
 * wrap exactly what `npm run build` produces. All audio runs through the
 * WebView's Web Audio implementation, which is why `AndroidWebView` is kept on
 * the modern Chromium engine and iOS requires 16+.
 */
const config: CapacitorConfig = {
  appId: 'com.monolith.hifi',
  appName: 'Monolith Hi-Fi',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
  ios: {
    contentInset: 'always',
  },
};

export default config;
