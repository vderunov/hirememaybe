import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// The SDK falls back to ANTHROPIC_* env vars. In the browser there are none; in tests they could
// hold real credentials of whoever runs them, so drop them all.
for (const name of Object.keys(process.env)) if (name.startsWith('ANTHROPIC_')) delete process.env[name]

// Uint8Array.prototype.toBase64 ships in current browsers but not in Node 24, which runs these tests.
if (!('toBase64' in Uint8Array.prototype)) {
  Object.defineProperty(Uint8Array.prototype, 'toBase64', {
    configurable: true,
    value(this: Uint8Array) {
      return Buffer.from(this).toString('base64')
    },
  })
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})
