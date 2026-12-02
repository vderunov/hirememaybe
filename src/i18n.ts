import { en } from './locales/en.ts'
import { uk } from './locales/uk.ts'

const KEY = 'hmm:v1:lang'

function readLang() {
  try {
    // Unit tests import this module in Node, where there is no localStorage.
    return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === 'en' ? 'en' : 'uk'
  } catch {
    return 'uk'
  }
}

// Switching language is rare, so it reloads the page: `t` stays a plain constant, no context or hooks.
export const lang = readLang()
export const t = lang === 'en' ? en : uk

export function setLang(next: typeof lang) {
  if (next === lang) return
  try {
    localStorage.setItem(KEY, next)
  } catch {
    // Blocked storage: a reload would come back in the same language, so stay put.
    return
  }
  location.reload()
}
