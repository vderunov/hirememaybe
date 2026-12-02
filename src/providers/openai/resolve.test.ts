import { expect, test } from 'vitest'
import { uk } from '../../locales/uk.ts'
import { getSpend } from '../../spend.ts'
import { json, mockApi } from '../../test/api.ts'
import { call, openaiError, refusal, response, say, search } from '../../test/openai.ts'
import { resolveCompanies } from './resolve.ts'

const report = (results: unknown[]) => call('report_careers_pages', { results })

test('searches the web and returns validated careers pages', async () => {
  const { requests } = mockApi(
    json(
      response([
        search('SoftServe careers'),
        report([
          { name: 'softserve', company: 'SoftServe', url: 'https://career.softserveinc.com/en-us/vacancies' },
          { name: 'Evil', company: 'Evil', url: 'http://127.0.0.1/admin' },
        ]),
      ]),
    ),
  )
  const result = await resolveCompanies('k', 'gpt-6.2-sol', ['SoftServe', 'Evil', 'Missing'])
  expect(result).toEqual({
    ok: true,
    resolved: {
      SoftServe: {
        status: 'found',
        company: 'SoftServe',
        url: 'https://career.softserveinc.com/en-us/vacancies',
        host: 'career.softserveinc.com',
        confirmed: false,
      },
      Evil: { status: 'not_found' },
      Missing: { status: 'not_found' },
    },
  })
  const body = requests[0].body as any
  expect(body).toMatchObject({ model: 'gpt-6.2-sol', store: false, max_tool_calls: 6 })
  expect(body.tools[0]).toEqual({ type: 'web_search' })
  expect(body.tools[1]).toMatchObject({ type: 'function', name: 'report_careers_pages', strict: true })
  expect(body.input[0].content).toContain('call report_careers_pages exactly once')
  expect(body.input[1].content).toBe('Company names:\n- SoftServe\n- Evil\n- Missing')
})

test('caps searches at 10', async () => {
  const { requests } = mockApi(json(response([report([])])))
  await resolveCompanies('k', 'm', ['a', 'b', 'c', 'd', 'e', 'f'])
  expect((requests[0].body as any).max_tool_calls).toBe(10)
})

test('refusal, no report, another tool call and API errors', async () => {
  mockApi(json(response([refusal()])))
  expect(await resolveCompanies('k', 'm', ['A'])).toEqual({ ok: false, message: uk.agent.resolveRefused })
  mockApi(json(response([say('Не знайшов.')])))
  expect(await resolveCompanies('k', 'm', ['A'])).toEqual({ ok: false, message: uk.agent.resolveEmpty })
  mockApi(json(response([call('something_else', {})])))
  expect(await resolveCompanies('k', 'm', ['A'])).toEqual({ ok: false, message: uk.agent.resolveEmpty })
  // A report in a cut-off or filtered response is not used: it may be partial.
  mockApi(json(response([report([{ name: 'A', company: 'A', url: 'https://a.com/jobs' }])], { status: 'incomplete' })))
  expect(await resolveCompanies('k', 'm', ['A'])).toEqual({ ok: false, message: uk.agent.resolveEmpty })
  mockApi(json({ ...response([], { status: 'incomplete' }), incomplete_details: { reason: 'content_filter' } }))
  expect(await resolveCompanies('k', 'm', ['A'])).toEqual({ ok: false, message: uk.agent.resolveRefused })
  mockApi(openaiError(429, 'insufficient_quota'))
  expect(await resolveCompanies('k', 'm', ['A'])).toEqual({ ok: false, message: uk.errors.payment('OpenAI Platform') })
})

test('counts tokens and web searches in the spend counter', async () => {
  mockApi(json(response([search('a'), search('b'), say('nothing')], { usage: { input_tokens: 1_000_000, output_tokens: 0 } })))
  await resolveCompanies('k', 'gpt-6.2-sol', ['SoftServe'])
  expect(getSpend().usd).toBeCloseTo(2.02)
})
