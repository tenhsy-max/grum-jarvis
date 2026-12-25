import path from 'path';
import fs from 'fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// 구름 자비스 업데이트 확인(lib/appUpdate.ts)이 이 앱의 빌드를 알아보게: tauri.conf.json 버전 + CI 커밋(GITHUB_SHA) + CI 빌드 번호(GITHUB_RUN_NUMBER).
// Android APK 워크플로는 GITHUB_SHA·GITHUB_RUN_NUMBER 를 스스로 넣어 주고, 로컬 빌드에서는 VITE_APP_VERSION / VITE_APP_COMMIT / VITE_APP_BUILD 로 넣는다.
// 릴리스 태그가 v1.0.4-b12 처럼 빌드 번호를 붙이므로, 앱도 자기 빌드 번호를 알아야 같은 릴리스를 '최신'으로 판정한다.
function appVersion(): string {
  if (process.env.VITE_APP_VERSION) return process.env.VITE_APP_VERSION;
  try {
    const conf = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../android/src-tauri/tauri.conf.json'), 'utf8'));
    if (conf && typeof conf.version === 'string' && conf.version) return conf.version;
  } catch {
    /* 설정 파일이 없으면 기본값 */
  }
  return '1.0.4';
}
const appCommit = process.env.VITE_APP_COMMIT || process.env.GITHUB_SHA || '';
const appBuild = process.env.VITE_APP_BUILD || process.env.GITHUB_RUN_NUMBER || '';

// VITE_SUPABASE_ANON_KEY is intentionally NOT required here: a missing key
// disables the savings leaderboard at runtime (see src/lib/supabase.ts) rather
// than failing the build, so the package/app stays publishable without it.
// ultron gui sets the proxy target without exposing an absolute API URL to the
// browser, so requests stay on Vite's origin even on a custom frontend port.
const apiTarget = process.env.OPENJARVIS_VITE_PROXY_TARGET
  || process.env.VITE_API_URL
  || 'http://localhost:8000';
const omniTarget = (process.env.OMNIROUTE_URL || 'http://127.0.0.1:20128')
  .replace(/\/v1\/?$/, '')
  .replace(/\/+$/, '');
const omniKey = (process.env.OMNIROUTE_API_KEY || '').trim();

export default defineConfig({
  define: {
    'import.meta.env.VITE_ULTRON_CLOUD_MODEL': JSON.stringify(
      process.env.ULTRON_CLOUD_MODEL || process.env.OMNIROUTE_MODEL || 'ultron-free',
    ),
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion()),
    'import.meta.env.VITE_APP_COMMIT': JSON.stringify(appCommit),
    'import.meta.env.VITE_APP_BUILD': JSON.stringify(appBuild),
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: '구름 자비스',
        short_name: '구름 자비스',
        lang: 'ko',
        description: '음성으로 대화하는 개인 AI 비서 — 구름 자비스(Grum Jarvis)',
        theme_color: '#161618',
        background_color: '#161618',
        display: 'standalone',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        navigateFallbackDenylist: [/^\/v1\//, /^\/health/, /^\/dashboard/, /^\/api\//],
      },
    }),
  ],
  build: {
    outDir: '../src/ultron/server/static',
    emptyOutDir: true,
    // Preserve the Vite 6 browser baseline for existing desktop webviews.
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom)[\\/]/ },
            {
              name: 'markdown',
              test: /node_modules[\\/](react-markdown|rehype-highlight|remark-gfm)[\\/]/,
            },
            { name: 'charts', test: /node_modules[\\/]recharts[\\/]/ },
            { name: 'router', test: /node_modules[\\/]react-router[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      // ws: true is required for the /v1/agents/events WebSocket. Without it
      // Vite proxies the HTTP request but not the upgrade, so the socket never
      // opens — no error, no close event, just silence — and every live agent
      // view sits empty in dev while working in a production build.
      '/v1': {
        target: apiTarget,
        changeOrigin: true,
        ws: true,
      },
      '/health': apiTarget,
      '/api': apiTarget,
      // Voice mode talks to the local OmniRoute gateway directly: ~0.3s to
      // first token vs ~4.6s through the agent server's tool-laden prompt.
      '/omni': {
        target: omniTarget,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/omni/, ''),
        ...(omniKey ? { headers: { Authorization: `Bearer ${omniKey}` } } : {}),
      },
    },
  },
});
