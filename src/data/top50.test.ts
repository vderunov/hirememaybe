import { expect, test } from 'vitest'
import { COMPANY_TYPES } from '../sources.ts'
import { TOP50 } from './top50.ts'

test('the generated Top-50 has ranks 1..50 and unique DOU slugs', () => {
  expect(TOP50.companies.map(c => c.rank)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1))
  const slugs = TOP50.companies.flatMap(c => (c.slug ? [c.slug] : []))
  expect(new Set(slugs).size).toBe(slugs.length)
  expect(slugs.every(s => /^[a-z0-9-]+$/.test(s))).toBe(true)
  expect(TOP50.article).toMatch(/^https:\/\/dou\.ua\/lenta\/articles\/top-50-/)
})

test('every company type can be picked in the type filter', () => {
  const types: string[] = [...COMPANY_TYPES]
  expect(TOP50.companies.filter(c => !types.includes(c.type))).toEqual([])
})
