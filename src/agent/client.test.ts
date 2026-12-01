import { describe, expect, test } from 'vitest'
import { uk } from '../locales/uk.ts'
import { apiError, json, mockApi } from '../test/api.ts'
import { checkKey, describeError, fallbackParams } from './client.ts'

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
    [402, 'billing_error', uk.errors.payment],
    [403, 'permission_error', uk.errors.permission],
    [404, 'not_found_error', uk.errors.notFound],
    [429, 'rate_limit_error', uk.errors.rateLimit],
    [500, 'api_error', uk.errors.overloaded],
    [529, 'overloaded_error', uk.errors.overloaded],
    [400, 'invalid_request_error', uk.errors.api(400, 'error')],
  ])('maps HTTP %i to a readable message', async (status, type, text) => {
    mockApi(apiError(status, type))
    expect(await checkKey('sk-ant-x', 'claude-sonnet-5-5')).toEqual({ ok: false, message: text })
  })

  test('network failure', async () => {
    mockApi(new TypeError('Failed to fetch'))
    expect(await checkKey('sk-ant-x', 'claude-sonnet-5-5')).toEqual({ ok: false, message: uk.errors.connection })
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

test('describeError falls back for non-API errors', () => {
  expect(describeError(new Error('boom'))).toBe(uk.errors.unknown)
})

test('fallbackParams: server-side fallback for Sonnet/Opus, none for Haiku', () => {
  expect(fallbackParams('claude-sonnet-5-5')).toEqual({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
  expect(fallbackParams('claude-opus-5-5')).toMatchObject({ fallbacks: 'default' })
  expect(fallbackParams('claude-haiku-5-5')).toEqual({})
})
