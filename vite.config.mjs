import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import branding from './scripts/vite-branding.mjs';
import offline from './scripts/vite-offline.mjs';
import { DESKTOP_LAYOUT_QUERY, MOBILE_LAYOUT_QUERY } from './src/utils/responsiveLayout.mjs';

export default defineConfig({
  // The server supplies the public base URL at runtime through the HTML base tag.
  base: './',
  plugins: [react(), branding(), offline()],
  css: {
    postcss: {
      plugins: [{
        postcssPlugin: 'responsive-layout',
        AtRule: {
          media(rule) {
            if (rule.params === '(--mobile-layout)') rule.params = MOBILE_LAYOUT_QUERY;
            if (rule.params === '(--desktop-layout)') rule.params = DESKTOP_LAYOUT_QUERY;
          }
        }
      }]
    }
  },
  build: {
    // Keep fonts as files: the production CSP allows only font-src 'self'.
    assetsInlineLimit: (filePath) => (/\.(woff2?|ttf|otf)$/.test(filePath) ? false : undefined)
  },
  server: {
    port: 3000
  }
});
