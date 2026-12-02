import { expect, test, vi } from 'vitest'
import {
  type Criteria,
  hasCriteria,
  loadCriteria,
  type Profile,
  rememberSearch,
  sameAsLastSearch,
  saveCriteria,
} from './criteria.ts'

const profile: Profile = {
  title: 'Frontend Developer',
  seniority: 'senior',
  years: 6,
  skills: ['React'],
  languages: [],
  location: null,
  salary: null,
  summary: '',
  highlights: [],
  sources: ['resume'],
}
const base: Criteria = { modes: ['keywords'], keywords: [], prompt: '', profile: null }

test('defaults to keywords + resume with nothing filled', () => {
  expect(loadCriteria()).toEqual({ modes: ['keywords', 'resume'], keywords: [], prompt: '', profile: null })
})

test('save and load round trip, merged over defaults', () => {
  saveCriteria({ ...base, keywords: ['React'] })
  expect(loadCriteria()).toEqual({ ...base, keywords: ['React'] })
  localStorage.setItem('hmm:v1:criteria', '{"prompt":"x"}')
  expect(loadCriteria()).toMatchObject({ prompt: 'x', modes: ['keywords', 'resume'] })
})

test('corrupt storage falls back to defaults', () => {
  localStorage.setItem('hmm:v1:criteria', '{oops')
  expect(loadCriteria()).toEqual({ modes: ['keywords', 'resume'], keywords: [], prompt: '', profile: null })
})

test('a stored profile with no title, skills or summary is no profile', () => {
  for (const stored of [{}, [], { languages: ['English'], location: 'Kyiv' }]) {
    localStorage.setItem('hmm:v1:criteria', JSON.stringify({ profile: stored }))
    expect(loadCriteria().profile).toBeNull()
  }
  localStorage.setItem('hmm:v1:criteria', JSON.stringify({ profile: { summary: 'Builds UIs' } }))
  expect(loadCriteria().profile).toMatchObject({ title: '', skills: [], summary: 'Builds UIs' })
})

test('saveCriteria reports full or blocked storage instead of throwing', () => {
  expect(saveCriteria(base)).toBe(true)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  expect(saveCriteria({ ...base, keywords: ['React'] })).toBe(false)
})

test('hasCriteria needs something to search by in an enabled mode', () => {
  expect(hasCriteria(base)).toBe(false)
  expect(hasCriteria({ ...base, keywords: ['React'] })).toBe(true)
  // Filled but disabled modes do not count.
  expect(hasCriteria({ ...base, modes: ['prompt'], keywords: ['React'] })).toBe(false)
  expect(hasCriteria({ ...base, modes: ['prompt'], prompt: '   ' })).toBe(false)
  expect(hasCriteria({ ...base, modes: ['prompt'], prompt: 'React jobs' })).toBe(true)
  expect(hasCriteria({ ...base, modes: ['resume'], profile })).toBe(true)
  expect(hasCriteria({ ...base, modes: ['linkedin'], profile })).toBe(true)
  expect(hasCriteria({ ...base, modes: ['resume'] })).toBe(false)
})

test('skills have a safety cap of 100, far above any real profile', async () => {
  const { sanitizeProfile } = await import('./criteria.ts')
  expect(sanitizeProfile({ skills: Array.from({ length: 150 }, (_, i) => `s${i}`) }).skills).toHaveLength(100)
})

test('sanitizeProfile caps every field to the edit form limits', async () => {
  const { sanitizeProfile } = await import('./criteria.ts')
  const p = sanitizeProfile({
    title: `  ${'T'.repeat(200)}  `,
    seniority: 'god',
    years: 7.5,
    skills: ['React', 'React', ' ', 42, 'S'.repeat(100), ...Array.from({ length: 40 }, (_, i) => `s${i}`)],
    languages: Array.from({ length: 10 }, (_, i) => `L${i}`),
    location: '   ',
    salary: `  from $${'9'.repeat(100)}  `,
    summary: 'x'.repeat(5000),
    sources: ['resume', 'evil', 'linkedin', 'resume'],
  })
  expect(p.salary).toBe(`from $${'9'.repeat(54)}`)
  // Blank or not text: no salary, as in profiles saved before the field.
  expect(sanitizeProfile({ salary: '  ' }).salary).toBeNull()
  expect(sanitizeProfile({ salary: 3500 }).salary).toBeNull()
  expect(sanitizeProfile({}).salary).toBeNull()
  expect(p.title).toHaveLength(80)
  expect(p.seniority).toBeNull()
  expect(p.years).toBeNull()
  expect(p.skills).toHaveLength(42)
  expect(p.skills.slice(0, 2)).toEqual(['React', 'S'.repeat(40)])
  expect(p.languages).toHaveLength(6)
  // Long enough for a level in words, as LinkedIn writes it: no cut mid-word.
  const linkedin = 'Ukrainian — Native or bilingual proficiency'
  expect(sanitizeProfile({ languages: [linkedin, 'L'.repeat(80)] }).languages).toEqual([linkedin, 'L'.repeat(50)])
  expect(p.location).toBeNull()
  expect(p.summary).toHaveLength(600)
  expect(p.sources).toEqual(['resume', 'linkedin'])
  expect(sanitizeProfile({ years: 61 }).years).toBeNull()
  expect(sanitizeProfile({ years: 6, seniority: 'senior' })).toMatchObject({
    years: 6,
    seniority: 'senior',
    title: '',
    skills: [],
  })
})

test('a stored profile that is not an object is dropped', async () => {
  const { loadCriteria } = await import('./criteria.ts')
  for (const profile of [null, 'profile', 42]) {
    localStorage.setItem('hmm:v1:criteria', JSON.stringify({ profile }))
    expect(loadCriteria().profile).toBeNull()
  }
})

test('loadCriteria rebuilds stored data instead of trusting it', () => {
  localStorage.setItem(
    'hmm:v1:criteria',
    JSON.stringify({
      modes: ['keywords', 'hack', 7],
      keywords: ['React', 1, 'K'.repeat(100)],
      prompt: 'p'.repeat(5000),
      linkedinUrl: { evil: true },
      profile: { title: 'Dev', summary: 'y'.repeat(2000) },
      extra: 'ignored',
    }),
  )
  const c = loadCriteria()
  expect(c.modes).toEqual(['keywords'])
  expect(c.keywords).toEqual(['React', 'K'.repeat(40)])
  expect(c.prompt).toHaveLength(1000)
  expect(c).not.toHaveProperty('linkedinUrl')
  expect(c.profile?.summary).toHaveLength(600)
  expect(c).not.toHaveProperty('extra')
  localStorage.setItem('hmm:v1:criteria', JSON.stringify({ modes: ['hack'] }))
  expect(loadCriteria().modes).toEqual(['keywords', 'resume'])
  localStorage.setItem('hmm:v1:criteria', 'null')
  expect(loadCriteria()).toMatchObject({ modes: ['keywords', 'resume'], profile: null })
})

test('sanitizeProfile keeps facts from the experience, capped; missing ones become an empty list', async () => {
  const { sanitizeProfile } = await import('./criteria.ts')
  expect(sanitizeProfile({}).highlights).toEqual([])
  const highlights = sanitizeProfile({ highlights: [...Array.from({ length: 30 }, (_, i) => `f${i}`), 5] }).highlights
  expect(highlights).toHaveLength(20)
  expect(sanitizeProfile({ highlights: ['y'.repeat(300)] }).highlights[0]).toHaveLength(120)
})

test('sameAsLastSearch: true only for the request the last finished search had', () => {
  const react: Criteria = { modes: ['keywords'], keywords: ['React'], prompt: 'remote only', profile: null }
  expect(sameAsLastSearch(react)).toBe(false)
  rememberSearch(react)
  expect(sameAsLastSearch(react)).toBe(true)
  // The prompt mode is off, so its text is not part of the request.
  expect(sameAsLastSearch({ ...react, prompt: 'Kyiv office' })).toBe(true)
  expect(sameAsLastSearch({ ...react, keywords: ['Node'] })).toBe(false)
  expect(sameAsLastSearch({ ...react, modes: ['keywords', 'prompt'] })).toBe(false)
})

test('blocked storage: the last search is not remembered, so nothing is skipped', () => {
  const react: Criteria = { modes: ['keywords'], keywords: ['React'], prompt: '', profile: null }
  const blocked = () => {
    throw new DOMException('blocked', 'SecurityError')
  }
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
  expect(() => rememberSearch(react)).not.toThrow()
  expect(sameAsLastSearch(react)).toBe(false)
})
