import { expect, test } from 'vitest'
import type { Profile } from './criteria.ts'
import { profileStamp, sanitizeFit } from './fit.ts'

const profile: Profile = {
  title: 'Frontend Developer',
  seniority: 'senior',
  years: 5,
  skills: ['React', 'TypeScript'],
  languages: ['English B2'],
  location: 'Kyiv',
  summary: 'Senior frontend.',
  sources: ['resume'],
}

test('profileStamp changes with the facts, not with where they came from', () => {
  const stamp = profileStamp(profile)
  expect(stamp).toMatch(/^[0-9a-z]+$/)
  expect(profileStamp({ ...profile, sources: ['resume', 'linkedin'] })).toBe(stamp)
  expect(profileStamp({ ...profile, skills: ['React', 'TypeScript', 'GraphQL'] })).not.toBe(stamp)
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
  expect(sanitizeFit({ items })?.items[0].note).toBe('5 років')
})
