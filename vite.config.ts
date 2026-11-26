import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

// Native config loading (the Vite default in future majors) does not provide
// CommonJS globals such as __dirname.
const projectRoot = import.meta.dirname;

/**
 * Injects a Content-Security-Policy only into the production build: the dev
 * server needs inline scripts for React Fast Refresh, so a strict policy there
 * would break HMR.
 */
function contentSecurityPolicy(): Plugin {
  const policy = [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'none'",
    // Tailwind uses inline style attributes throughout the hardware chassis.
    "style-src 'self' 'unsafe-inline'",
    'script-src \'self\'',
    // Fonts ship inside the bundle; no font CDN is allowed.
    "font-src 'self' data:",
    // Cover art comes from remote catalogues; local imports use blob: URLs.
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: data:",
    'worker-src \'self\' blob:',
    // Metadata lookups: iTunes, MusicBrainz, Cover Art Archive, LRCLIB, Lyrics.ovh.
    "connect-src 'self' https://itunes.apple.com https://musicbrainz.org https://coverartarchive.org https://lrclib.net https://api.lyrics.ovh",
  ].join('; ');

  return {
    name: 'monolith-content-security-policy',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '</title>',
        `</title>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`
      );
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      contentSecurityPolicy(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(projectRoot, 'dist');
          const srcAssets = path.resolve(projectRoot, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(projectRoot, '.'),
      },
    },
    build: {
      // Panel chunks are intentionally split; keep the warning threshold honest
      // without hiding genuinely oversized vendor chunks.
      chunkSizeWarningLimit: 600,
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
