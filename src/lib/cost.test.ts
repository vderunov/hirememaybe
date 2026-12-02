import assert from 'node:assert/strict'
import { expect, test } from 'vitest'
import { addUsage, approx, emptyUsage, estimateCost, formatUsd } from './cost.ts'

test('sums usage across turns', () => {
  let u = emptyUsage()
  u = addUsage(u, {
    input_tokens: 100,
    output_tokens: 10,
    cache_read_input_tokens: 1000,
    server_tool_use: { web_search_requests: 2, web_fetch_requests: 3 },
  })
  u = addUsage(u, { input_tokens: 50, output_tokens: 5, cache_creation_input_tokens: 200, cache_read_input_tokens: null })
  assert.deepEqual(u, { input: 150, output: 15, cacheWrite: 200, cacheRead: 1000, webSearches: 2, webFetches: 3 })
})

test('prices Sonnet 5.5 with cache and web search', () => {
  const u = { input: 1_000_000, output: 100_000, cacheWrite: 1_000_000, cacheRead: 1_000_000, webSearches: 10, webFetches: 40 }
  // 2 + 2.5 + 0.2 + 1 + 0.1 (web fetch has no per-request fee)
  assert.ok(Math.abs(estimateCost(u, 'claude-sonnet-5-5') - 5.8) < 1e-9)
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

test('addUsage tolerates missing optional fields', () => {
  assert.deepEqual(addUsage(emptyUsage(), { input_tokens: 1, output_tokens: 2, server_tool_use: null }), {
    input: 1,
    output: 2,
    cacheWrite: 0,
    cacheRead: 0,
    webSearches: 0,
    webFetches: 0,
  })
  assert.equal(addUsage(emptyUsage(), { input_tokens: 0, output_tokens: 0, server_tool_use: {} }).webFetches, 0)
})

test('approx marks an estimate, but not a "< $0.01" that is already one', () => {
  expect(approx('$0.05')).toBe('≈ $0.05')
  expect(approx('$0.02–0.08')).toBe('≈ $0.02–0.08')
  expect(approx('< $0.01')).toBe('< $0.01')
})
