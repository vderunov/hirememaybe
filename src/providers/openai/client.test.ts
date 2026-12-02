import { describe, expect, test } from 'vitest'
import { emptyUsage } from '../../lib/cost.ts'
import { uk } from '../../locales/uk.ts'
import { json, mockApi } from '../../test/api.ts'
import { openaiError } from '../../test/openai.ts'
import { addUsage, checkKey, describeError } from './client.ts'

describe('checkKey', () => {
  test('ok when the model info loads; sends the key as a bearer token', async () => {
    const { requests } = mockApi(json({ id: 'gpt-6.2-sol', object: 'model', created: 0, owned_by: 'openai' }))
    expect(await checkKey('sk-proj-x', 'gpt-6.2-sol')).toEqual({ ok: true })
    expect(requests[0].url).toBe('https://api.openai.com/v1/models/gpt-6.2-sol')
    expect(requests[0].headers.get('authorization')).toBe('Bearer sk-proj-x')
  })

  test.each([
    [401, null, uk.errors.auth],
    [429, 'insufficient_quota', uk.errors.payment('OpenAI Platform')],
    [429, 'credit_balance_exhausted', uk.errors.payment('OpenAI Platform')],
    [429, 'organization_spend_limit_exceeded', uk.errors.limit('OpenAI Platform')],
    [429, 'project_spend_limit_exceeded', uk.errors.limit('OpenAI Platform')],
    [429, 'organization_usage_limit_exceeded', uk.errors.limit('OpenAI Platform')],
    [429, 'rate_limit_exceeded', uk.errors.rateLimit],
    [429, null, uk.errors.rateLimit],
    [403, null, uk.errors.permission('OpenAI Platform')],
    [404, 'model_not_found', uk.errors.notFound],
    [500, null, uk.errors.overloaded('OpenAI')],
    [400, 'invalid_value', uk.errors.api(400, 'error')],
  ])('maps HTTP %i (%s) to a readable message', async (status, code, text) => {
    mockApi(openaiError(status, code))
    expect(await checkKey('sk-x', 'gpt-6.2-sol')).toEqual({ ok: false, message: text })
  })

  test('network failure', async () => {
    mockApi(new TypeError('Failed to fetch'))
    expect(await checkKey('sk-x', 'gpt-6.2-sol')).toEqual({ ok: false, message: uk.errors.connection('api.openai.com') })
  }, 15_000)
})

test('a billing 429 is recognised by its type too', async () => {
  mockApi(openaiError(429, 'some_new_code', 'error', 'insufficient_quota'))
  expect(await checkKey('sk-x', 'gpt-6.2-sol')).toEqual({ ok: false, message: uk.errors.payment('OpenAI Platform') })
})

test('a 400 without a message shows just the status; non-API errors fall back', async () => {
  mockApi(json({ unexpected: true }, 400))
  expect(await checkKey('k', 'm')).toEqual({ ok: false, message: uk.errors.api(400) })
  expect(describeError(new Error('boom'))).toBe(uk.errors.unknown)
})

test('addUsage splits cached and cache-written tokens out of input_tokens and adds tool counts', () => {
  const u = addUsage(
    emptyUsage(),
    { input_tokens: 1000, output_tokens: 50, input_tokens_details: { cached_tokens: 600, cache_write_tokens: 300 } },
    { searches: 2, fetches: 3 },
  )
  expect(u).toEqual({ input: 100, output: 50, cacheWrite: 300, cacheRead: 600, webSearches: 2, webFetches: 3 })
  expect(addUsage(u, { input_tokens: 7, output_tokens: 1 })).toMatchObject({ input: 107, output: 51, webSearches: 2 })
  expect(addUsage(u, null)).toEqual(u)
})
