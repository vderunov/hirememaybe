import { useSyncExternalStore } from 'react'
import { estimateCost, type Usage } from './lib/cost.ts'

// What the user's keys spent through this site in this browser, since the first call or the last reset.
// A list-price estimate from each API response's usage report: the providers' billing APIs need an admin key,
// so the exact amount is only in their consoles. A request cancelled mid-stream is counted only in part:
// the input Anthropic reported at its start, the searches OpenAI finished.

const KEY = 'hmm:v1:spend'

export type Spend = { usd: number; since: string | null }

const empty: Spend = { usd: 0, since: null }

function parse(raw: string | null): Spend {
  try {
    const saved = JSON.parse(raw ?? 'null')
    const usd = saved?.usd
    const since = typeof saved?.since === 'string' && !Number.isNaN(Date.parse(saved.since)) ? saved.since : null
    return typeof usd === 'number' && Number.isFinite(usd) && usd >= 0 && since ? { usd, since } : empty
  } catch {
    return empty
  }
}

// useSyncExternalStore needs the same object back while nothing changed, so the parse is cached by the raw text.
let raw: string | null | undefined
let snapshot = empty

export function getSpend() {
  let current: string | null = null
  try {
    current = localStorage.getItem(KEY)
  } catch {
    // No storage (Node, blocked cookies): nothing was spent here as far as we know.
  }
  if (current !== raw) {
    raw = current
    snapshot = parse(current)
  }
  return snapshot
}

const listeners = new Set<() => void>()

function save(spend: Spend) {
  try {
    localStorage.setItem(KEY, JSON.stringify(spend))
  } catch {
    // Full storage is reported by the tracker save; the counter just stays where it was.
  }
  for (const listener of listeners) listener()
}

export function track(usage: Usage, model: string) {
  const usd = estimateCost(usage, model)
  if (!(usd > 0)) return
  const { usd: sum, since } = getSpend()
  save({ usd: sum + usd, since: since ?? new Date().toISOString() })
}

// Starts counting again from now; the counter stays visible at zero.
export const resetSpend = () => save({ usd: 0, since: new Date().toISOString() })

function subscribe(listener: () => void) {
  listeners.add(listener)
  // Other tabs of the site write the same record.
  const onStorage = (e: StorageEvent) => (e.key === KEY || e.key === null) && listener()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export const useSpend = () => useSyncExternalStore(subscribe, getSpend, () => empty)
