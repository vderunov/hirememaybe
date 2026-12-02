import { describe, expect, test } from 'vitest'
import { uk } from '../../locales/uk.ts'
import { getSpend } from '../../spend.ts'
import { apiError, json, message, mockApi, serverToolUse, text, toolUse } from '../../test/api.ts'
import { resolveCompanies } from './resolve.ts'

const report = (results: unknown) => json(message([toolUse('report_careers_pages', { results })], 'tool_use'))

describe('resolveCompanies', () => {
  test('returns validated careers pages and sends web search limited to Ukraine context', async () => {
    const { requests } = mockApi(
      report([
        { name: 'softserve', company: 'SoftServe', url: 'https://career.softserveinc.com/en-us/vacancies?utm=x' },
        { name: 'Sigma', company: null, url: 'https://career.sigma.software/' },
      ]),
    )
    const result = await resolveCompanies('k', 'claude-sonnet-5-5', ['SoftServe', 'Sigma'])

    expect(result).toEqual({
      ok: true,
      resolved: {
        // Name match is case-insensitive; the query string is dropped.
        SoftServe: {
          status: 'found',
          company: 'SoftServe',
          url: 'https://career.softserveinc.com/en-us/vacancies',
          host: 'career.softserveinc.com',
          confirmed: false,
        },
        // Missing company falls back to the name the user typed.
        Sigma: {
          status: 'found',
          company: 'Sigma',
          url: 'https://career.sigma.software',
          host: 'career.sigma.software',
          confirmed: false,
        },
      },
    })
    const body = requests[0].body as any
    expect(body.messages[0].content).toBe('Company names:\n- SoftServe\n- Sigma')
    expect(body.tools[0]).toMatchObject({
      type: 'web_search_20260209',
      name: 'web_search',
      max_uses: 4,
    })
    expect(body.tools[1].name).toBe('report_careers_pages')
    expect(body.tools[1].strict).toBe(true)
    expect(body.fallbacks).toBe('default')
  })

  test('unsafe, invalid or missing URLs become not_found', async () => {
    mockApi(
      report([
        { name: 'Evil', company: 'Evil', url: 'http://192.168.1.1/admin' },
        { name: 'Js', company: 'Js', url: 'javascript:alert(1)' },
        { name: 'Null', company: null, url: null },
      ]),
    )
    const result = await resolveCompanies('k', 'claude-sonnet-5-5', ['Evil', 'Js', 'Null', 'Absent'])
    expect(result).toEqual({
      ok: true,
      resolved: {
        Evil: { status: 'not_found' },
        Js: { status: 'not_found' },
        Null: { status: 'not_found' },
        Absent: { status: 'not_found' },
      },
    })
  })

  test('a report without results marks every name as not found', async () => {
    mockApi(json(message([toolUse('report_careers_pages', {})], 'tool_use')))
    expect(await resolveCompanies('k', 'claude-sonnet-5-5', ['A'])).toEqual({
      ok: true,
      resolved: { A: { status: 'not_found' } },
    })
  })

  test('caps web search uses at 10 and uses the basic search tool on Haiku', async () => {
    const { requests } = mockApi(report([]))
    await resolveCompanies('k', 'claude-haiku-5-5', ['a', 'b', 'c', 'd', 'e', 'f'])
    const body = requests[0].body as any
    expect(body.tools[0]).toMatchObject({ type: 'web_search_20250305', max_uses: 10 })
    expect(body.fallbacks).toBeUndefined()
  })

  test('resumes a paused turn by resending the assistant content', async () => {
    const paused = message([serverToolUse('web_search', { query: 'SoftServe careers' })], 'pause_turn')
    const { requests } = mockApi(
      json(paused),
      report([{ name: 'SoftServe', company: 'SoftServe', url: 'https://softserve.com/jobs' }]),
    )
    const result = await resolveCompanies('k', 'claude-sonnet-5-5', ['SoftServe'])

    expect(result.ok).toBe(true)
    expect(requests).toHaveLength(2)
    const messages = (requests[1].body as any).messages
    expect(messages).toHaveLength(2)
    expect(messages[1]).toEqual({ role: 'assistant', content: paused.content })
    // Both requests reach the spend counter: 2 × (10 input × $2/M + 5 output × $10/M) on Sonnet 5.5.
    expect(getSpend().usd).toBeCloseTo(0.00014, 10)
  })

  test('gives up after 4 paused turns', async () => {
    const { requests } = mockApi(json(message([serverToolUse('web_search', { query: 'q' })], 'pause_turn')))
    expect(await resolveCompanies('k', 'claude-sonnet-5-5', ['A'])).toEqual({ ok: false, message: uk.agent.resolveEmpty })
    expect(requests).toHaveLength(4)
  })

  test('refusal and max_tokens come before the report: a cut-off report is not used', async () => {
    const partial = toolUse('report_careers_pages', { results: [{ name: 'A', company: 'A', url: 'https://a.com/jobs' }] })
    mockApi(json(message([partial], 'refusal')))
    expect(await resolveCompanies('k', 'claude-sonnet-5-5', ['A'])).toEqual({ ok: false, message: uk.agent.resolveRefused })
    mockApi(json(message([partial], 'max_tokens')))
    expect(await resolveCompanies('k', 'claude-sonnet-5-5', ['A'])).toEqual({ ok: false, message: uk.agent.resolveEmpty })
  })

  test('end_turn without the report tool call', async () => {
    const { requests } = mockApi(json(message([text('I could not find it.')])))
    expect(await resolveCompanies('k', 'claude-sonnet-5-5', ['A'])).toEqual({ ok: false, message: uk.agent.resolveEmpty })
    expect(requests).toHaveLength(1)
  })

  test('ignores other tool calls', async () => {
    mockApi(json(message([toolUse('something_else', {})], 'tool_use')))
    expect(await resolveCompanies('k', 'claude-sonnet-5-5', ['A'])).toEqual({ ok: false, message: uk.agent.resolveEmpty })
  })

  test('API errors are described', async () => {
    mockApi(apiError(402, 'billing_error'))
    expect(await resolveCompanies('k', 'claude-sonnet-5-5', ['A'])).toEqual({
      ok: false,
      message: uk.errors.payment('Claude Console'),
    })
  })
})
