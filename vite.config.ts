/// <reference types="vitest/config" />

import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The only external origin the app may talk to is the Claude API.
// Injected at build time only: Vite dev server needs inline scripts for HMR.
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  // React sets style props through the CSSOM, which CSP allows; no inline <style> or style= in HTML.
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  'connect-src https://api.anthropic.com',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const cspPlugin = (): Plugin => ({
  name: 'csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' },
  ],
})

export default defineConfig({
  base: './',
  plugins: [react(), cspPlugin()],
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
