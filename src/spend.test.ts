import { act, renderHook } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { emptyUsage } from './lib/cost.ts'
import { getSpend, resetSpend, track, useSpend } from './spend.ts'

const million = { ...emptyUsage(), input: 1_000_000 }

test('starts empty, with no start date', () => {
  expect(getSpend()).toEqual({ usd: 0, since: null })
})

test('adds each call at the model’s list price and remembers when counting began', () => {
  vi.useFakeTimers({ now: new Date('2026-12-02T10:00:00Z') })
  track(million, 'claude-sonnet-5-5')
  vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
  track({ ...emptyUsage(), webSearches: 3 }, 'claude-sonnet-5-5')
  vi.useRealTimers()
  expect(getSpend().usd).toBeCloseTo(2.03)
  expect(getSpend().since).toBe('2026-12-02T10:00:00.000Z')
})

test('a call that cost nothing does not start the counter', () => {
  track(emptyUsage(), 'claude-sonnet-5-5')
  expect(getSpend().since).toBeNull()
})

test('reset goes back to zero and starts counting from now', () => {
  track(million, 'gpt-6.2-sol')
  resetSpend()
  expect(getSpend().usd).toBe(0)
  expect(getSpend().since).not.toBeNull()
})

test('ignores broken stored data', () => {
  for (const raw of ['{', '{"usd":-1,"since":"2026-12-02T00:00:00Z"}', '{"usd":1,"since":"nope"}', '"x"']) {
    localStorage.setItem('hmm:v1:spend', raw)
    expect(getSpend()).toEqual({ usd: 0, since: null })
  }
})

test('the hook updates on a new call and on a change from another tab', () => {
  const { result } = renderHook(() => useSpend())
  act(() => track(million, 'claude-sonnet-5-5'))
  expect(result.current.usd).toBeCloseTo(2)
  act(() => {
    localStorage.setItem('hmm:v1:spend', JSON.stringify({ usd: 5, since: '2026-12-01T00:00:00Z' }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'hmm:v1:spend' }))
  })
  expect(result.current.usd).toBe(5)
})
