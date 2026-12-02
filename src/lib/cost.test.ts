import assert from 'node:assert/strict'
import { expect, test } from 'vitest'
import { approx, estimateCost, formatUsd } from './cost.ts'

test('prices Sonnet 5.5 with cache and web search', () => {
  const u = { input: 1_000_000, output: 100_000, cacheWrite: 1_000_000, cacheRead: 1_000_000, webSearches: 10, webFetches: 40 }
  // 2 + 2.5 + 0.1 (cache reads at 0.05x) + 1 + 0.1 (web fetch has no per-request fee)
  assert.ok(Math.abs(estimateCost(u, 'claude-sonnet-5-5') - 5.7) < 1e-9)
})

test('prices an OpenAI model with cache writes and web search', () => {
  const u = { input: 1_000_000, output: 100_000, cacheWrite: 1_000_000, cacheRead: 1_000_000, webSearches: 10, webFetches: 0 }
  // 8 input + 10 cache writes (1.25x) + 0.4 cache reads + 4 output + 0.1 for 10 searches at $0.01
  expect(estimateCost(u, 'gpt-6.2-astra')).toBeCloseTo(22.5, 9)
})

test('formats small amounts', () => {
  assert.equal(formatUsd(0.004), '< $0.01')
  assert.equal(formatUsd(0.416), '$0.42')
})

test('unknown model prices as the default (Sonnet 5.5); totalTokens sums all token kinds', async () => {
  const { totalTokens } = await import('./cost.ts')
  const u = { input: 1_000_000, output: 0, cacheWrite: 0, cacheRead: 0, webSearches: 0, webFetches: 0 }
  assert.equal(estimateCost(u, 'mystery-model'), estimateCost(u, 'claude-sonnet-5-5'))
  assert.equal(estimateCost(u, 'claude-haiku-5-5'), 0.1)
  assert.equal(totalTokens({ input: 1, output: 2, cacheWrite: 3, cacheRead: 4, webSearches: 9, webFetches: 9 }), 10)
})

test('approx marks an estimate, but not a "< $0.01" that is already one', () => {
  expect(approx('$0.05')).toBe('≈ $0.05')
  expect(approx('$0.02–0.08')).toBe('≈ $0.02–0.08')
  expect(approx('< $0.01')).toBe('< $0.01')
})
