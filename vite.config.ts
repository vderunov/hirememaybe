/// <reference types="vitest/config" />

import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { PROVIDER_IDS, PROVIDERS } from './src/providers/registry.ts'

// The only external origins the app may talk to are the AI providers' APIs.
// Injected at build time only: Vite dev server needs inline scripts for HMR.
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  // React sets style props through the CSSOM, which CSP allows; no inline <style> or style= in HTML.
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  // 'self': Vercel Web Analytics posts page views to this site's own /_vercel/insights.
  `connect-src 'self' ${PROVIDER_IDS.map(id => `https://${PROVIDERS[id].host}`).join(' ')}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

// Short commit sha in the footer shows which build is live.
const commit = (() => {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7)
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return 'dev'
  }
})()

export default defineConfig({
  base: './',
  define: { __COMMIT__: JSON.stringify(commit) },
  // Each provider's SDK is imported lazily, so the dev server finds it only on first use, re-bundles and
  // reloads the page, dropping whatever was in progress (a resume being read). Bundling both up front avoids it.
  optimizeDeps: { include: ['@anthropic-ai/sdk', 'openai'] },
  plugins: [
    react(),
    {
      name: 'csp',
      apply: 'build',
      transformIndexHtml: () => [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' },
      ],
    },
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // main.tsx only mounts <App />; test helpers are not product code.
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/main.tsx'],
      reporter: ['text', 'html'],
      // CI fails if coverage drops. Excluding code needs a reason in the PR.
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
})
