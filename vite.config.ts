import { defineConfig } from 'vitest/config'
import { loadEnv, type Plugin } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const base = '/hoop-lab/'
// Keep fetch private to the Vision module, in both the document and its worker.
// 1.5.0 can send usage statistics on close. It offers no public logging switch.
// https://github.com/google-ai-edge/mediapipe/issues/6407
function localVision(): Plugin {
  return {
    name: 'mediapipe-local-only',
    enforce: 'pre',
    transform(source, id) {
      if (!id.split('?')[0].endsWith('/vision_bundle.mjs')) return
      if (!source.includes('odml.pa.googleapis.com/v1/log') || !source.includes('await fetch(')) {
        throw new Error('Review the MediaPipe network policy before upgrading tasks-vision')
      }
      const guard = `/*! HOOP LAB modification: Google MediaPipe Tasks Vision 1.5.0, Apache-2.0. Restrict fetch to local model assets. */
 const fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, globalThis.location.href);
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  if (url.origin !== globalThis.location.origin || method !== 'GET') {
    return Promise.resolve(new Response(null, {status:403}));
  }
  return globalThis.fetch(input,init);
 };
 `
      return { code: guard + source, map: null }
    },
  }
}
function security(mode: string): Plugin {
  const api = loadEnv(mode, process.cwd(), 'VITE_API_BASE_URL').VITE_API_BASE_URL?.trim()
  let origin = ''
  if (api) {
    const url = new URL(api)
    if (
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw Error('VITE_API_BASE_URL には Worker の HTTPS オリジンを指定してください')
    origin = url.origin
  }
  return {
    name: 'connection-policy',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: `connect-src 'self' ${origin} blob: data:; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'`,
          },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}
export default defineConfig(({ mode }) => ({
  base,
  preview: { port: 42768 },
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
  worker: { format: 'es', plugins: () => [localVision()] },
  plugins: [
    localVision(),
    security(mode),
    react(),
    tailwindcss(),
    VitePWA({
      injectRegister: false,
      registerType: 'prompt',
      scope: base,
      manifest: {
        name: 'HOOP LAB | バスケを科学する。',
        short_name: 'HOOP LAB',
        description: 'バスケのフォーム分析、練習、記録をこの端末で。',
        lang: 'ja',
        scope: base,
        start_url: base,
        display: 'standalone',
        theme_color: '#090b10',
        background_color: '#090b10',
        icons: [192, 512].map((n) => ({
          src: base + 'icons/icon-' + n + '.png',
          sizes: n + 'x' + n,
          type: 'image/png',
          purpose: 'any maskable',
        })),
      },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        navigateFallback: base + 'index.html',
        maximumFileSizeToCacheInBytes: 20000000,
        globPatterns: ['**/*.{html,js,css,wasm,task,svg,png,webp,woff2,webmanifest,txt}'],
      },
    }),
  ],
  test: { include: ['tests/**/*.test.ts'] },
}))

