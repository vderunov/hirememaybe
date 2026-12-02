import { expect, test } from 'vitest'
import { daysAgo, freshness, localDay, parsePosted, postedWhen } from './dates.ts'

const now = new Date('2026-12-01T10:00:00')

test('parsePosted accepts only real dates between 2000 and today', () => {
  expect(parsePosted('2026-11-28', now)).toBe('2026-11-28')
  expect(parsePosted('2026-12-02', now)).toBe('2026-12-02') // one day of time-zone slack
  for (const bad of [
    '2026-12-05',
    '1999-12-31',
    '2026-02-30',
    '2026-13-01',
    '28.11.2026',
    '2026-11-28T10:00',
    3,
    null,
    undefined,
  ])
    expect(parsePosted(bad, now), String(bad)).toBeNull()
})

test('daysAgo counts calendar days', () => {
  expect(daysAgo('2026-12-01', now)).toBe(0)
  expect(daysAgo('2026-11-30', now)).toBe(1)
  expect(daysAgo('2026-11-01', now)).toBe(30)
})

test('daysAgo turns over at midnight, not after 24 hours', () => {
  expect(daysAgo('2026-11-30', new Date('2026-12-01T00:01:00'))).toBe(1)
  expect(daysAgo('2026-12-01', new Date('2026-12-01T23:59:00'))).toBe(0)
  expect(daysAgo('2026-11-30', new Date('2026-12-01T23:59:00'))).toBe(1)
})

test('parsePosted boundaries: tomorrow and 2000-01-01 pass, the day after tomorrow and 1999 do not', () => {
  expect(parsePosted('2026-12-02', now)).toBe('2026-12-02')
  expect(parsePosted('2026-12-03', now)).toBeNull()
  expect(parsePosted('2000-01-01', now)).toBe('2000-01-01')
  expect(parsePosted('1999-12-31', now)).toBeNull()
})

test('postedWhen: relative within a month, an exact date after', () => {
  expect(postedWhen('2026-12-01', 'en', now)).toBe('today')
  expect(postedWhen('2026-11-30', 'en', now)).toBe('yesterday')
  expect(postedWhen('2026-11-28', 'en', now)).toBe('3 days ago')
  expect(postedWhen('2026-11-28', 'uk', now)).toBe('3 дні тому')
  expect(postedWhen('2026-12-02', 'en', now)).toBe('today') // never "in 1 day"
  expect(postedWhen('2026-09-15', 'en', now)).toBe('Sep 15, 2026')
})

test('freshness: a week is fresh, over a month is old', () => {
  expect(freshness('2026-11-25', now)).toBe('fresh')
  expect(freshness('2026-11-10', now)).toBe('normal')
  expect(freshness('2026-10-01', now)).toBe('old')
})

test('localDay is the calendar day where the user is, not in UTC', () => {
  const zone = process.env.TZ
  try {
    // 23:30 UTC on Dec 2 is already 01:30 on Dec 3 in Kyiv.
    process.env.TZ = 'Europe/Kyiv'
    expect(localDay('2026-12-02T23:30:00Z')).toBe('2026-12-03')
    expect(localDay(new Date('2026-01-05T10:00:00Z'))).toBe('2026-01-05')
    process.env.TZ = 'UTC'
    expect(localDay('2026-12-02T23:30:00Z')).toBe('2026-12-02')
  } finally {
    process.env.TZ = zone
  }
})
