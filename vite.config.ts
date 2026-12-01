import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// `base` stays '/' here. The GitHub Pages workflow passes the real base path
// (e.g. /gym-progress/) with `vite build --base`, and the PWA manifest's
// scope and start_url follow it.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // Never reload on our own: a new version waits until the user taps
      // "Reload" (UpdateBanner), so an update can't interrupt a workout.
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Gym Progress',
        short_name: 'Gym Progress',
        description: 'Personal workout tracker. All data stays on this device.',
        lang: 'en',
        dir: 'ltr',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#16161a',
        theme_color: '#16161a',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Precache the whole app so it opens offline.
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        cleanupOutdatedCaches: true,
        // Take control on first install, so offline works from the first launch.
        // Later updates still wait for the user (skipWaiting stays off).
        clientsClaim: true,
        // Rest-over push notifications (public/push-sw.js).
        importScripts: ['push-sw.js'],
      },
    }),
  ],
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  test: {
    include: ['src/**/*.test.ts', 'push-server/src/**/*.test.ts'],
    setupFiles: ['fake-indexeddb/auto'],
  },
});
