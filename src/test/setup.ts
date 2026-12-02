import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// The SDKs fall back to ANTHROPIC_* and OPENAI_* env vars. In the browser there are none; in tests they could
// hold real credentials of whoever runs them, so drop them all.
for (const name of Object.keys(process.env))
  if (name.startsWith('ANTHROPIC_') || name.startsWith('OPENAI_')) delete process.env[name]

// jsdom does not implement modal dialogs: open and close them the plain way.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
HTMLDialogElement.prototype.close = function () {
  this.open = false
  this.dispatchEvent(new Event('close'))
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})
