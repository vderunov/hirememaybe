import { expect, test } from 'vitest'
import type { Profile } from '../../criteria.ts'
import { profileStamp } from '../../fit.ts'
import { uk } from '../../locales/uk.ts'
import { getSpend } from '../../spend.ts'
import { json, mockApi } from '../../test/api.ts'
import { call, openaiError, openPage, refusal, response, say, search } from '../../test/openai.ts'
import { checkFit } from './fit.ts'

const profile: Profile = {
  title: 'Frontend Developer',
  seniority: 'senior',
  years: 5,
  skills: ['React', 'TypeScript'],
  languages: ['English B2'],
  location: null,
  salary: null,
  summary: '',
  highlights: [],
  sources: ['resume'],
}

const job = { url: 'https://jobs.dou.ua/companies/acme/vacancies/1', host: 'jobs.dou.ua', title: 'Senior React', company: 'Acme' }

const report = (input: Record<string, unknown> = {}, callId = 'call_fit') =>
  call(
    'report_fit',
    {
      found: true,
      summary: 'Твій React — головне.',
      items: [
        { requirement: 'React', nice: false, status: 'have', note: '5 років' },
        { requirement: 'GraphQL', nice: true, status: 'new', note: '' },
      ],
      ...input,
    },
    callId,
  )

const opened = (ok = true) => openPage(job.url, ok ? 'completed' : 'failed')
const reply = (...items: Record<string, unknown>[]) => json(response(items as never[]))

const check = (signal = new AbortController().signal) =>
  checkFit({ apiKey: 'sk-test', model: 'gpt-6.2-sol', job, profile, signal, retryDelay: 0 })

test('opens the vacancy and returns a checked comparison stamped with the profile', async () => {
  const { requests } = mockApi(reply(search('acme react'), opened(), report()))
  const result = await check()
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.fit.items.map(i => i.status)).toEqual(['have', 'new'])
  expect(result.fit.stamp).toBe(profileStamp(profile))
  expect(result.fit.cost).toBeGreaterThan(0)

  const body = requests[0].body as any
  expect(body).toMatchObject({ model: 'gpt-6.2-sol', store: false, reasoning: { effort: 'low' }, max_tool_calls: 3 })
  expect(body.tools[0]).toEqual({ type: 'web_search', filters: { allowed_domains: ['jobs.dou.ua'] } })
  expect(body.tools[1]).toMatchObject({ type: 'function', name: 'report_fit', strict: true })
  expect(body.tools[1].parameters.required).toEqual(['found', 'items', 'summary'])
  expect(body.input[0].content).toContain('Open the vacancy URL with web search (open the page itself) and read only that page.')
  expect(body.input[1].content).toContain('<profile>')
  expect(body.input[1].content).not.toContain('sources')
})

test('a page that did not open is asked for once more in the same conversation; a second failure gives no comparison', async () => {
  const { requests } = mockApi(reply(opened(false), report()), reply(opened(), report({}, 'call_2')))
  expect((await check()).ok).toBe(true)
  expect(requests).toHaveLength(2)
  // Regression: what parse() adds to the output must not go back as input.
  expect(JSON.stringify((requests[1].body as any).input)).not.toMatch(/"parsed(_arguments)?"/)
  expect((requests[1].body as any).input.at(-1)).toEqual({
    type: 'function_call_output',
    call_id: 'call_fit',
    output: expect.stringContaining('could not be fetched'),
  })

  const twice = mockApi(reply(opened(false), report()))
  expect(await check()).toEqual({ ok: false, message: uk.fit.unreachable })
  expect(twice.requests).toHaveLength(2)
})

test('a failed open without a report is retried with a plain request', async () => {
  const { requests } = mockApi(reply(say('Не вдалося.')), reply(opened(), report()))
  expect((await check()).ok).toBe(true)
  expect((requests[1].body as any).input.at(-1)).toEqual({
    role: 'user',
    content: expect.stringContaining('could not be fetched'),
  })
})

test('a page that opened but is not the vacancy is not retried', async () => {
  const { requests } = mockApi(reply(opened(), report({ found: false, items: [] })))
  expect(await check()).toEqual({ ok: false, message: uk.fit.unreachable })
  expect(requests).toHaveLength(1)
})

test('cancelling during the pause before a retry stops at once', async () => {
  const { requests } = mockApi(reply(opened(false), report()))
  const controller = new AbortController()
  // The default 4 s pause: a wait that ignored the cancel would hold the result that long.
  const pending = checkFit({ apiKey: 'k', model: 'gpt-6.2-sol', job, profile, signal: controller.signal })
  await new Promise(resolve => setTimeout(resolve, 50))
  const cancelledAt = performance.now()
  controller.abort()
  expect(await pending).toEqual({ ok: false, message: uk.fit.stopped })
  expect(performance.now() - cancelledAt).toBeLessThan(500)
  expect(requests).toHaveLength(1)
})

test('another page on the vacancy host is not the vacancy: retried, then no comparison', async () => {
  // Regression: any opened page used to count, so a report about a listing was accepted.
  const { requests } = mockApi(reply(openPage('https://jobs.dou.ua/companies/acme/vacancies'), report()))
  expect(await check()).toEqual({ ok: false, message: uk.fit.unreachable })
  expect(requests).toHaveLength(2)

  // The same page with a trailing slash and a tracking parameter is still the vacancy.
  mockApi(reply(openPage(`${job.url}/?utm_source=dou`), report()))
  expect((await check()).ok).toBe(true)
})

test('the comparison adds its cost, searches included, to the spend counter', async () => {
  mockApi(json(response([search('acme'), opened(), report()], { usage: { input_tokens: 5000, output_tokens: 400 } })))
  const result = await check()
  // 5000 input × $2/M + 400 output × $10/M + 1 search × $0.01 on GPT-6.2 Sol.
  expect(getSpend().usd).toBeCloseTo(0.024, 10)
  expect(result.ok && result.fit.cost).toBeCloseTo(0.024, 10)
})

test('refusal, no report and an empty report are reported', async () => {
  mockApi(reply(refusal()))
  expect(await check()).toEqual({ ok: false, message: uk.fit.refused })
  mockApi(json({ ...response([opened()], { status: 'incomplete' }), incomplete_details: { reason: 'content_filter' } }))
  expect(await check()).toEqual({ ok: false, message: uk.fit.refused })
  // Out of tokens: the report may be cut off, so it is not used.
  mockApi(json(response([opened(), report()], { status: 'incomplete' })))
  expect(await check()).toEqual({ ok: false, message: uk.fit.noAnswer })
  mockApi(reply(opened(), say('Готово.')))
  expect(await check()).toEqual({ ok: false, message: uk.fit.noAnswer })
  mockApi(reply(opened(), report({ items: [] })))
  expect(await check()).toEqual({ ok: false, message: uk.fit.empty })
})

test('API errors and cancelling', async () => {
  mockApi(openaiError(401))
  expect(await check()).toEqual({ ok: false, message: uk.errors.auth })
  mockApi(reply(opened(), report()))
  const controller = new AbortController()
  controller.abort()
  expect(await check(controller.signal)).toEqual({ ok: false, message: uk.fit.stopped })
})
