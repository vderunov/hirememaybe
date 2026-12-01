import { inject } from '@vercel/analytics'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/global.css'
import { App } from './App.tsx'
import { lang } from './i18n.ts'

document.documentElement.lang = lang

// Clickjacking guard: frame-ancestors does not work in a meta CSP. vercel.json sends it as a header,
// but other static hosts may not, so the app also refuses to render inside another site's frame.
if (window.top !== window.self) {
  document.body.textContent = 'hire me, maybe cannot run inside a frame. Open it directly.'
} else {
  // Vercel Web Analytics: cookieless page-view counts, served from this site's own /_vercel/insights.
  inject()
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
