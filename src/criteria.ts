import { t } from './i18n.ts'

export const SENIORITY = ['intern', 'junior', 'middle', 'senior', 'lead', 'principal'] as const

export type Profile = {
  title: string
  seniority: (typeof SENIORITY)[number] | null
  years: number | null
  skills: string[]
  languages: string[]
  location: string | null
  // Expectation as the candidate wrote it ("from $3500"). Sent with the search, so a vacancy paying less scores lower.
  salary: string | null
  summary: string
  // Facts a job may ask about that the skills do not show: education, domains, leadership, projects.
  // Used to compare the profile with a job, not sent with the search.
  highlights: string[]
  sources: ('resume' | 'linkedin')[]
}

export const MODES = [
  { id: 'keywords', label: t.modes.keywords },
  { id: 'resume', label: t.modes.resume },
  { id: 'linkedin', label: t.modes.linkedin },
  { id: 'prompt', label: t.modes.prompt },
] as const

export type Mode = (typeof MODES)[number]['id']

export const LIMITS = {
  keywords: 20,
  keywordLength: 40,
  searchKeywords: 4, // board search needs every word to match, so only the first few go into the query
  prompt: 1000,
  pdfBytes: 10 * 1024 * 1024,
  linkedinText: 30_000,
  // Profile fields: the edit form and sanitizeProfile use the same caps.
  title: 80,
  years: 60,
  skills: 100, // a safety cap, not a product limit: stops a crafted document from stuffing the search prompt
  skillLength: 40,
  languages: 6,
  languageLength: 30,
  location: 80,
  salary: 60,
  summary: 600,
  highlights: 20,
  highlightLength: 120,
}

export type Criteria = {
  modes: Mode[]
  keywords: string[]
  prompt: string
  profile: Profile | null
}

const KEY = 'hmm:v1:criteria'
const empty: Criteria = { modes: ['keywords', 'resume'], keywords: [], prompt: '', profile: null }

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const list = (v: unknown, count: number, max: number) =>
  Array.isArray(v)
    ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(x => x.trim().slice(0, max)))].slice(
        0,
        count,
      )
    : []

// Profile text ends up in the search agent's prompt, so cap it to what the edit form allows,
// whether it came from the model or from storage.
export function sanitizeProfile(p: Record<string, unknown>): Profile {
  const years = p.years
  return {
    title: clean(p.title, LIMITS.title),
    seniority: SENIORITY.find(s => s === p.seniority) ?? null,
    years: typeof years === 'number' && Number.isInteger(years) && years >= 0 && years <= LIMITS.years ? years : null,
    skills: list(p.skills, LIMITS.skills, LIMITS.skillLength),
    languages: list(p.languages, LIMITS.languages, LIMITS.languageLength),
    location: clean(p.location, LIMITS.location) || null,
    salary: clean(p.salary, LIMITS.salary) || null,
    summary: clean(p.summary, LIMITS.summary),
    highlights: list(p.highlights, LIMITS.highlights, LIMITS.highlightLength),
    sources: (['resume', 'linkedin'] as const).filter(s => Array.isArray(p.sources) && p.sources.includes(s)),
  }
}

// Storage can be edited by anything running on this origin: rebuild every field instead of trusting it.
export function loadCriteria(): Criteria {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
    const modes = list(saved.modes, MODES.length, 20).filter((m): m is Mode => MODES.some(x => x.id === m))
    const profile = saved.profile && typeof saved.profile === 'object' ? sanitizeProfile(saved.profile) : null
    return {
      modes: modes.length ? modes : empty.modes,
      keywords: list(saved.keywords, LIMITS.keywords, LIMITS.keywordLength),
      prompt: typeof saved.prompt === 'string' ? saved.prompt.slice(0, LIMITS.prompt) : '',
      // A stored {} or [] sanitizes to a blank profile, which would count as something to search by.
      profile: profile && (profile.title || profile.skills.length || profile.summary) ? profile : null,
    }
  } catch {
    return empty
  }
}

// False when storage is full or blocked: the caller tells the user the change was not kept.
export function saveCriteria(criteria: Criteria) {
  try {
    localStorage.setItem(KEY, JSON.stringify(criteria))
    return true
  } catch {
    return false
  }
}

export const activeKeywords = (c: Criteria) => (c.modes.includes('keywords') ? c.keywords : [])
export const activeProfile = (c: Criteria) => (c.modes.includes('resume') || c.modes.includes('linkedin') ? c.profile : null)
export const activePrompt = (c: Criteria) => (c.modes.includes('prompt') ? c.prompt.trim() : '')

// What the last finished search was asked for. The same request again means the tracked jobs were already
// weighed against it, so the agent may skip them; after a change they deserve a fresh look.
const SEARCHED = 'hmm:v1:searched'
const asked = (c: Criteria) => JSON.stringify([activeKeywords(c), activeProfile(c), activePrompt(c)])

export function sameAsLastSearch(c: Criteria) {
  try {
    return localStorage.getItem(SEARCHED) === asked(c)
  } catch {
    return false
  }
}

export function rememberSearch(c: Criteria) {
  try {
    localStorage.setItem(SEARCHED, asked(c))
  } catch {
    // Not remembered: the next search looks at every job again, as if the request had changed.
  }
}

export const hasCriteria = (c: Criteria) => activeKeywords(c).length > 0 || activeProfile(c) !== null || activePrompt(c) !== ''
