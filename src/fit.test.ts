import { expect, test } from 'vitest'
import type { Profile } from './criteria.ts'
import { confirmFact, profileStamp, sanitizeFit } from './fit.ts'

const profile: Profile = {
  title: 'Frontend Developer',
  seniority: 'senior',
  years: 5,
  skills: ['React', 'TypeScript'],
  languages: ['English B2'],
  location: 'Kyiv',
  salary: null,
  summary: 'Senior frontend.',
  highlights: [],
  sources: ['resume'],
}

test('profileStamp changes with the facts, not with where they came from', () => {
  const stamp = profileStamp(profile)
  expect(stamp).toMatch(/^[0-9a-z]+$/)
  expect(profileStamp({ ...profile, sources: ['resume', 'linkedin'] })).toBe(stamp)
  expect(profileStamp({ ...profile, skills: ['React', 'TypeScript', 'GraphQL'] })).not.toBe(stamp)
})

test('a salary changes the stamp; without one the stamp is what it was before the field existed', () => {
  // Computed by the code before salary was added: comparisons saved then must not turn outdated.
  expect(profileStamp(profile)).toBe('1lpt1zb')
  expect(profileStamp({ ...profile, salary: 'від $3500' })).not.toBe('1lpt1zb')
})

test('sanitizeFit keeps valid items, drops broken and repeated ones, and caps text', () => {
  const fit = sanitizeFit({
    checkedAt: '2026-12-01T10:00:00.000Z',
    stamp: 'abc',
    cost: 0.03,
    summary: '  Твій React — головне.  ',
    items: [
      { requirement: 'React', nice: false, status: 'have', note: '5 років' },
      { requirement: 'react', nice: false, status: 'have', note: 'дубль' },
      { requirement: 'Next.js', nice: true, status: 'related', note: 'x'.repeat(500) },
      { requirement: 'GraphQL', nice: 'yes', status: 'new' },
      { requirement: 'Kotlin', status: 'gap' },
      { requirement: '   ', status: 'have' },
      null,
    ],
  })
  expect(fit?.summary).toBe('Твій React — головне.')
  expect(fit?.items.map(i => [i.requirement, i.status, i.nice])).toEqual([
    ['React', 'have', false],
    ['Next.js', 'related', true],
    ['GraphQL', 'new', false],
  ])
  expect(fit?.items[1].note.length).toBe(240)
  expect(fit?.items[2].note).toBe('')
  expect(fit?.checkedAt).toBe('2026-12-01T10:00:00.000Z')
  expect(fit?.cost).toBe(0.03)
  expect(fit?.stamp).toBe('abc')
})

test('sanitizeFit fills missing or bad bookkeeping fields and caps the list', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ requirement: `Skill ${i}`, status: 'have' }))
  const fit = sanitizeFit({ checkedAt: 'never', stamp: 5, cost: -1, items })
  expect(fit?.items.length).toBe(30)
  expect(Number.isNaN(Date.parse(fit?.checkedAt ?? ''))).toBe(false)
  expect(fit?.stamp).toBe('')
  expect(fit?.cost).toBe(0)
  expect(fit?.summary).toBe('')
  expect(sanitizeFit({ items, cost: 'a lot' })?.cost).toBe(0)
})

test('sanitizeFit returns null without usable items', () => {
  expect(sanitizeFit(null)).toBeNull()
  expect(sanitizeFit({ items: 'React' })).toBeNull()
  expect(sanitizeFit({ items: [{ requirement: 'React', status: 'maybe' }] })).toBeNull()
})

test('sanitizeFit keeps a known language, strips Markdown from text', () => {
  const items = [{ requirement: 'React', status: 'have', note: '**5 років**' }]
  expect(sanitizeFit({ items, lang: 'en' })?.lang).toBe('en')
  expect(sanitizeFit({ items, lang: 'de' })?.lang).toBeNull()
  expect(sanitizeFit({ items, summary: '`React` — так' })?.summary).toBe('React — так')
  // A summary a little over the asked length is kept whole; only a runaway one is cut.
  const long = 'Так. '.repeat(100).trim()
  expect(sanitizeFit({ items, summary: long.slice(0, 450) })?.summary).toBe(long.slice(0, 450).trim())
  expect(sanitizeFit({ items, summary: long })?.summary.length).toBeLessThanOrEqual(600)
  expect(sanitizeFit({ items })?.items[0].note).toBe('5 років')
})

test('confirmFact moves an item to "have" as the user\'s own and adds the fact to the profile; undo reverses it', () => {
  const fit = sanitizeFit({
    stamp: profileStamp(profile),
    items: [
      { requirement: 'GraphQL', status: 'new', note: 'hint' },
      { requirement: 'React', status: 'have' },
    ],
  }) as NonNullable<ReturnType<typeof sanitizeFit>>
  const added = confirmFact(
    { ...profile, highlights: ['graphql'] },
    { ...fit, stamp: profileStamp({ ...profile, highlights: ['graphql'] }) },
    'GraphQL',
    true,
  )
  // The same fact in another case is replaced, not repeated.
  expect(added.profile.highlights).toEqual(['GraphQL'])
  expect(added.fit.items[0]).toMatchObject({ requirement: 'GraphQL', status: 'have', mine: true, note: 'hint' })
  expect(added.fit.items[1]).toMatchObject({ status: 'have', mine: false })
  // This comparison follows the change it caused.
  expect(added.fit.stamp).toBe(profileStamp(added.profile))

  const undone = confirmFact(added.profile, added.fit, 'GraphQL', false)
  expect(undone.profile.highlights).toEqual([])
  expect(undone.fit.items[0]).toMatchObject({ status: 'new', mine: false })
  expect(undone.fit.stamp).toBe(profileStamp(undone.profile))
})

test('confirmFact leaves an already outdated comparison marked as outdated', () => {
  const fit = sanitizeFit({ stamp: 'old', items: [{ requirement: 'GraphQL', status: 'new' }] }) as NonNullable<
    ReturnType<typeof sanitizeFit>
  >
  expect(confirmFact(profile, fit, 'GraphQL', true).fit.stamp).toBe('old')
})

test('sanitizeFit keeps the "mine" mark only when it is exactly true', () => {
  const fit = sanitizeFit({
    items: [
      { requirement: 'A', status: 'have', mine: true },
      { requirement: 'B', status: 'have', mine: 'yes' },
    ],
  })
  expect(fit?.items.map(i => i.mine)).toEqual([true, false])
})

test('profileStamp of a profile without facts matches the stamp from before facts existed', () => {
  // Pinned: the djb2 hash of this profile without sources and highlights, as stored before facts existed.
  expect(profileStamp({ ...profile, highlights: [] })).toBe('1lpt1zb')
  expect(profileStamp({ ...profile, highlights: ['Fintech'] })).not.toBe('1lpt1zb')
})

test('confirmFact adds no fact beyond the cap of 20, but may replace one already there', () => {
  const full = { ...profile, highlights: Array.from({ length: 20 }, (_, i) => `Fact ${i}`) }
  const fit = sanitizeFit({ stamp: profileStamp(full), items: [{ requirement: 'GraphQL', status: 'new' }] }) as NonNullable<
    ReturnType<typeof sanitizeFit>
  >
  const refused = confirmFact(full, fit, 'GraphQL', true)
  expect(refused.profile).toBe(full)
  expect(refused.fit).toBe(fit)
  expect(confirmFact(full, fit, 'fact 3', true).profile.highlights).toHaveLength(20)
  expect(confirmFact(full, fit, 'fact 3', true).profile.highlights[19]).toBe('fact 3')
})
