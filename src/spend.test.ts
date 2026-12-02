import { act, renderHook } from '@testing-library/react'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { emptyUsage } from './lib/cost.ts'
import { getSpend, resetSpend, track, useSpend } from './spend.ts'

const million = { ...emptyUsage(), input: 1_000_000 }

afterEach(() => {
  vi.useRealTimers()
})

test('starts empty, with no start date', () => {
  expect(getSpend()).toEqual({ usd: 0, since: null })
})

test('adds each call at the model’s list price and remembers when counting began', () => {
  vi.useFakeTimers({ now: new Date('2026-12-02T10:00:00Z') })
  track(million, 'claude-sonnet-5-5')
  vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
  track({ ...emptyUsage(), webSearches: 3 }, 'claude-sonnet-5-5')
  expect(getSpend().usd).toBeCloseTo(2.03, 9)
  expect(getSpend().since).toBe('2026-12-02T10:00:00.000Z')
})

test('a call that cost nothing does not start the counter', () => {
  track(emptyUsage(), 'claude-sonnet-5-5')
  expect(getSpend().since).toBeNull()
})

test('reset goes back to zero and starts counting from now', () => {
  vi.useFakeTimers({ now: new Date('2026-12-02T10:00:00Z') })
  track(million, 'gpt-6.2-sol')
  vi.setSystemTime(new Date('2026-12-05T08:30:00Z'))
  resetSpend()
  expect(getSpend()).toEqual({ usd: 0, since: '2026-12-05T08:30:00.000Z' })
})

test('ignores broken stored data', () => {
  for (const raw of [
    '{',
    '{"usd":-1,"since":"2026-12-02T00:00:00Z"}',
    '{"usd":1,"since":"nope"}',
    '"x"',
    '{"usd":null,"since":"2026-12-02T00:00:00Z"}',
    '{"usd":true,"since":"2026-12-02T00:00:00Z"}',
    '{"usd":"3","since":"2026-12-02T00:00:00Z"}',
  ]) {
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

test('the hook resets when another tab clears all storage', () => {
  const { result } = renderHook(() => useSpend())
  act(() => track(million, 'claude-sonnet-5-5'))
  act(() => {
    localStorage.clear()
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
  })
  expect(result.current).toEqual({ usd: 0, since: null })
})

test('the hook ignores changes to other keys in another tab', () => {
  const { result } = renderHook(() => useSpend())
  act(() => {
    localStorage.setItem('hmm:v1:spend', JSON.stringify({ usd: 5, since: '2026-12-01T00:00:00Z' }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'hmm:v1:model' }))
  })
  expect(result.current.usd).toBe(0)
})

test('server rendering shows nothing spent', () => {
  localStorage.setItem('hmm:v1:spend', JSON.stringify({ usd: 5, since: '2026-12-01T00:00:00Z' }))
  const Spent = () => String(useSpend().usd)
  expect(renderToString(createElement(Spent))).toBe('0')
})
