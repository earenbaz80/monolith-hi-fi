export const APP_NAME = 'Monolith Hi-Fi';
export const APP_VERSION = '1.0.4';
export const APP_CREATED_DATE = '2026-11-26';
export const AUTHOR_NAME = 'Edel Arencibia Baez';
export const DEFAULT_UPDATE_FEED_URL = './version.json';
/**
 * The APK carries its own copy of version.json, so in the native shell that
 * file can only ever describe the installed build. The APK asks GitHub for the
 * feed of the published release instead. The URL lives here and not in a
 * setting because the builds already installed need it to stay reachable.
 */
export const NATIVE_UPDATE_FEED_URL =
  'https://raw.githubusercontent.com/earenbaz80/monolith-hi-fi/main/public/version.json';
export const TARGET_PLATFORMS_LABEL = 'Android · iOS';

/**
 * Android build number of this build, injected by vite.config.ts from
 * android/app/build.gradle. Gradle is the only source, so nothing can drift;
 * it is 0 in tooling that does not run the define, and the update check then
 * falls back to comparing the version name.
 */
declare const __APP_VERSION_CODE__: number;
export const APP_VERSION_CODE: number =
  typeof __APP_VERSION_CODE__ === 'number' ? __APP_VERSION_CODE__ : 0;
