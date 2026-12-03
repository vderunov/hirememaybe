import { LIMITS, type Profile } from './criteria.ts'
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
  // mine: the user said they have it, so it moved from "new" to "have".
  items: { requirement: string; nice: boolean; status: (typeof FIT_STATUSES)[number]; note: string; mine: boolean }[]
}

// A short hash of what the comparison depends on. Sources are left out: they say where a fact came from.
// So are highlights and the salary while empty: profiles saved before those fields existed keep their stamp,
// and their comparisons are not marked as outdated by an upgrade.
export function profileStamp({ sources: _, highlights, salary, ...rest }: Profile) {
  const profile = { ...rest, ...(salary ? { salary } : {}), ...(highlights.length ? { highlights } : {}) }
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
  const items = r.items.slice(0, 30).flatMap(entry => {
    const i = (entry ?? {}) as Record<string, unknown>
    const requirement = text(i.requirement, 120)
    const status = FIT_STATUSES.find(s => s === i.status)
    // A repeated requirement is dropped: the list keys on it, and it would read as a second item anyway.
    if (!requirement || !status || seen.has(requirement.toLowerCase())) return []
    seen.add(requirement.toLowerCase())
    return [{ requirement, nice: i.nice === true, status, note: plainText(text(i.note, 240) ?? ''), mine: i.mine === true }]
  })
  if (items.length === 0) return null
  const cost = Number(r.cost)
  return {
    checkedAt: typeof r.checkedAt === 'string' && !Number.isNaN(Date.parse(r.checkedAt)) ? r.checkedAt : new Date().toISOString(),
    stamp: typeof r.stamp === 'string' ? r.stamp.slice(0, 16) : '',
    lang: r.lang === 'uk' || r.lang === 'en' ? r.lang : null,
    cost: Number.isFinite(cost) && cost > 0 ? cost : 0,
    // Room beyond the 300 characters asked for: models often write a sentence more, and a cut one reads broken.
    summary: plainText(text(r.summary, 600) ?? ''),
    items,
  }
}

// The user says a requirement listed as new is theirs, or takes that back. The fact goes into (or out of)
// the profile's highlights, so later comparisons know it too, and the item moves between "new" and "have".
// This comparison keeps up with the change it caused; others see a changed profile and offer an update.
export function confirmFact(profile: Profile, fit: Fit, requirement: string, mine: boolean) {
  const same = (h: string) => h.toLowerCase() === requirement.toLowerCase()
  const rest = profile.highlights.filter(h => !same(h))
  // The UI offers no "mine" once the facts are full; a call anyway changes nothing.
  if (mine && rest.length >= LIMITS.highlights) return { profile, fit }
  const next = { ...profile, highlights: mine ? [...rest, requirement.slice(0, LIMITS.highlightLength)] : rest }
  const current = fit.stamp === profileStamp(profile)
  return {
    profile: next,
    fit: {
      ...fit,
      stamp: current ? profileStamp(next) : fit.stamp,
      items: fit.items.map(i =>
        i.requirement === requirement ? { ...i, status: mine ? ('have' as const) : ('new' as const), mine } : i,
      ),
    },
  }
}
