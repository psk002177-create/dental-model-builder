import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // GitHub Pages serves the app under /<repo>/
  base: process.env.PAGES_BASE ?? '/',
  worker: { format: 'es' },
  // shown in the top bar so a user can tell which version is running
  define: { __BUILD__: JSON.stringify(new Date(Date.now() + 9 * 3600e3).toISOString().slice(5, 16).replace('T', ' ')) },
  optimizeDeps: { exclude: ['manifold-3d'] },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icon.svg'],
      manifest: {
        name: '모델 빌더',
        short_name: '모델 빌더',
        description: '구강 스캔으로 교합기용 출력 모델 만들기 (오프라인)',
        lang: 'ko',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#2563eb',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      mode: 'production',
      workbox: {
        globPatterns: ['**/*.{js,css,html,wasm,svg,webmanifest}'],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        navigateFallback: 'index.html',
      },
    }),
  ],
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 120000, hookTimeout: 120000 },
});
