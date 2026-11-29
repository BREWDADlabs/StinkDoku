import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';
import { swPlugin } from '../tools/vite-sw.mjs';

// Built from the repo root: `vite build --config app/vite.config.ts`.
// The static files (art, scenes, icons, the manifest and the About, Privacy and Support pages) are in app/static.
export default defineConfig({
  root: 'app',
  base: './',
  publicDir: 'static',
  plugins: [preact(), swPlugin()],
  // The apps run on iOS 15 and later (the Xcode deployment target), and an Android phone can have an old system WebView.
  // Without a CSS target the minifier writes media queries the short way, (width>=600px), which Safari before 16.4 and
  // Chrome before 104 do not understand: there every size rule was silently skipped. It also dropped the vh line kept
  // in front of a dvh one for phones that have no dvh. Keep this as old as the oldest phone the apps install on.
  build: { outDir: 'dist', emptyOutDir: true, cssTarget: ['safari15', 'chrome90'] },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/scenes': 'http://127.0.0.1:8787',
    },
  },
});
