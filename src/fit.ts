import type { Profile } from './criteria.ts'
import { plainText } from './lib/text.ts'
import { text } from './lib/validate.ts'

// How one requirement of a vacancy relates to the profile. "new" is information, not a shortfall:
// the UI never counts or highlights it.
export const FIT_STATUSES = ['have', 'related', 'new'] as const

export type Fit = {
  checkedAt: string
  // profileStamp of the profile it was made from: a different stamp means the profile changed since.
  stamp: string
  // Interface language it was written in: after a switch, the user is offered a fresh one.
  lang: 'uk' | 'en' | null
  cost: number
  summary: string
  items: { requirement: string; nice: boolean; status: (typeof FIT_STATUSES)[number]; note: string }[]
}

const MAX_ITEMS = 30

// A short hash of what the comparison depends on. Sources are left out: they say where a fact came from.
export function profileStamp({ sources: _, ...profile }: Profile) {
  let hash = 5381
  for (const char of JSON.stringify(profile)) hash = Math.imul(hash, 33) ^ (char.codePointAt(0) as number)
  return (hash >>> 0).toString(36)
}

// From the model or from an imported file: both untrusted, so every field is checked and capped.
// Null when no requirement survives.
export function sanitizeFit(raw: unknown): Fit | null {
  const r = (raw ?? {}) as Record<string, unknown>
  if (!Array.isArray(r.items)) return null
  const seen = new Set<string>()
  const items = r.items.slice(0, MAX_ITEMS).flatMap(entry => {
    const i = (entry ?? {}) as Record<string, unknown>
    const requirement = text(i.requirement, 120)
    const status = FIT_STATUSES.find(s => s === i.status)
    // A repeated requirement is dropped: the list keys on it, and it would read as a second item anyway.
    if (!requirement || !status || seen.has(requirement.toLowerCase())) return []
    seen.add(requirement.toLowerCase())
    return [{ requirement, nice: i.nice === true, status, note: plainText(text(i.note, 240) ?? '') }]
  })
  if (items.length === 0) return null
  const cost = Number(r.cost)
  return {
    checkedAt: typeof r.checkedAt === 'string' && !Number.isNaN(Date.parse(r.checkedAt)) ? r.checkedAt : new Date().toISOString(),
    stamp: typeof r.stamp === 'string' ? r.stamp.slice(0, 16) : '',
    lang: r.lang === 'uk' || r.lang === 'en' ? r.lang : null,
    cost: Number.isFinite(cost) && cost > 0 ? cost : 0,
    summary: plainText(text(r.summary, 400) ?? ''),
    items,
  }
}
