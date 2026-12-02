import assert from 'node:assert/strict'
import { describe, expect, test } from 'vitest'
import { emptyUsage } from '../../lib/cost.ts'
import { uk } from '../../locales/uk.ts'
import { apiError, json, mockApi } from '../../test/api.ts'
import { addUsage, checkKey, describeError, fallbackParams } from './client.ts'

describe('checkKey', () => {
  test('ok when the model info loads; sends the key and the browser-access header', async () => {
    const { requests } = mockApi(json({ id: 'claude-sonnet-5-5', type: 'model' }))
    expect(await checkKey('sk-ant-x', 'claude-sonnet-5-5')).toEqual({ ok: true })
    expect(requests[0].url).toBe('https://api.anthropic.com/v1/models/claude-sonnet-5-5')
    expect(requests[0].headers.get('authorization')).toBe('Bearer sk-ant-x')
    expect(requests[0].headers.get('anthropic-dangerous-direct-browser-access')).toBe('true')
  })

  test.each([
    [401, 'authentication_error', uk.errors.auth],
    [402, 'billing_error', uk.errors.payment('Claude Console')],
    [403, 'permission_error', uk.errors.permission('Claude Console')],
    [404, 'not_found_error', uk.errors.notFound],
    [429, 'rate_limit_error', uk.errors.rateLimit],
    [500, 'api_error', uk.errors.overloaded('Claude')],
    [529, 'overloaded_error', uk.errors.overloaded('Claude')],
    [400, 'invalid_request_error', uk.errors.api(400, 'error')],
  ])('maps HTTP %i to a readable message', async (status, type, text) => {
    mockApi(apiError(status, type))
    expect(await checkKey('sk-ant-x', 'claude-sonnet-5-5')).toEqual({ ok: false, message: text })
  })

  test('network failure', async () => {
    mockApi(new TypeError('Failed to fetch'))
    expect(await checkKey('sk-ant-x', 'claude-sonnet-5-5')).toEqual({
      ok: false,
      message: uk.errors.connection('api.anthropic.com'),
    })
  }, 15_000)
})

test('a 400 shows the API message; a body without one shows just the status', async () => {
  mockApi(apiError(400, 'invalid_request_error', 'tools.0.web_search_20260209: Country code UA is not supported.'))
  expect(await checkKey('k', 'm')).toEqual({
    ok: false,
    message: uk.errors.api(400, 'tools.0.web_search_20260209: Country code UA is not supported.'),
  })
  mockApi(json({ unexpected: true }, 400))
  expect(await checkKey('k', 'm')).toEqual({ ok: false, message: uk.errors.api(400) })
})

test('a 401 for an organization that blocks browser requests says so, not that the key is invalid', async () => {
  mockApi(apiError(401, 'authentication_error', 'CORS requests are not allowed for this Organization because of its settings.'))
  expect(await checkKey('sk-ant-x', 'claude-sonnet-5-5')).toEqual({
    ok: false,
    message: uk.errors.browserBlocked('Claude Console'),
  })
})

test('describeError falls back for non-API errors', () => {
  expect(describeError(new Error('boom'))).toBe(uk.errors.unknown)
})

test('fallbackParams: server-side fallback for Sonnet/Opus, none for Haiku', () => {
  expect(fallbackParams('claude-sonnet-5-5')).toEqual({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
  expect(fallbackParams('claude-opus-5-5')).toMatchObject({ fallbacks: 'default' })
  expect(fallbackParams('claude-haiku-5-5')).toEqual({})
})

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
