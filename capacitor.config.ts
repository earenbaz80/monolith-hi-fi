import type {CapacitorConfig} from '@capacitor/cli';

/**
 * Native shells for Android and iOS.
 *
 * `webDir` points at the Vite production build, so the native projects always
 * wrap exactly what `npm run build` produces.
 */
const config: CapacitorConfig = {
  appId: 'com.monolith.hifi',
  appName: 'Monolith Hi-Fi',
  webDir: 'dist',
};

export default config;
