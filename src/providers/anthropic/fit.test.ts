import { expect, test } from 'vitest'
import type { Profile } from '../../criteria.ts'
import { profileStamp } from '../../fit.ts'
import { uk } from '../../locales/uk.ts'
import { getSpend } from '../../spend.ts'
import { apiError, json, message, mockApi, serverToolUse, text, toolUse } from '../../test/api.ts'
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

const fetched = (ok = true, url = job.url, error = 'url_not_accessible') => ({
  type: 'web_fetch_tool_result',
  tool_use_id: 'srvtoolu_web_fetch',
  content: ok
    ? {
        type: 'web_fetch_result',
        url,
        retrieved_at: '2026-12-01T10:00:00Z',
        content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'React, GraphQL' } },
      }
    : { type: 'web_fetch_tool_result_error', error_code: error },
})

const report = (input: Record<string, unknown> = {}) =>
  toolUse('report_fit', {
    found: true,
    summary: 'Твій React — головне.',
    items: [
      { requirement: 'React', nice: false, status: 'have', note: '5 років' },
      { requirement: 'GraphQL', nice: true, status: 'new', note: '' },
    ],
    ...input,
  })

const reply = (content: Record<string, unknown>[], stop = 'tool_use') =>
  json(message([serverToolUse('web_fetch', { url: job.url }), ...(content as never[])], stop))

const check = (model = 'claude-sonnet-5-5', signal = new AbortController().signal) =>
  checkFit({ apiKey: 'sk-ant-test', model, job, profile, signal, retryDelay: 0 })

test('reads the vacancy and returns a checked comparison stamped with the profile', async () => {
  const { requests } = mockApi(reply([fetched(), report()]))
  const result = await check()
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.fit.items.map(i => i.status)).toEqual(['have', 'new'])
  expect(result.fit.stamp).toBe(profileStamp(profile))
  expect(result.fit.cost).toBeGreaterThan(0)

  const { body, headers } = requests[0]
  const tools = body.tools as Record<string, unknown>[]
  expect(tools[0]).toMatchObject({ type: 'web_fetch_20250910', allowed_domains: ['jobs.dou.ua'], max_uses: 2 })
  expect(tools[1]).toMatchObject({ name: 'report_fit', strict: true })
  expect(body.output_config).toEqual({ effort: 'low' })
  expect(body.fallbacks).toBe('default')
  expect(headers.get('anthropic-beta')).toContain('server-side-fallback')
  // The profile goes as data, without where it came from.
  const prompt = (body.messages as { content: string }[])[0].content
  expect(prompt).toContain(job.url)
  expect(prompt).toContain('<profile>')
  expect(prompt).not.toContain('sources')
  expect(String(body.system)).toContain('Never call anything a gap')
  expect(String(body.system)).toContain('Open the vacancy URL with web_fetch and read only that page.')
  // The list comes before the summary, and the summary keeps each item's status.
  const schema = (tools[1] as { input_schema: { required: string[]; properties: object } }).input_schema
  expect(schema.required).toEqual(['found', 'items', 'summary'])
  expect(Object.keys(schema.properties)).toEqual(['found', 'items', 'summary'])
  expect(String(body.system)).toContain('Mention each item only with the status it has in the list')
  // No gendered past tense, and language levels by CEFR.
  expect(String(body.system)).toContain('past-tense verb')
  expect(String(body.system)).toContain('B2 Upper-Intermediate')
})

test('continues after pause_turn', async () => {
  const { requests } = mockApi(
    json(message([serverToolUse('web_fetch', { url: job.url }), fetched()], 'pause_turn')),
    json(message([report()], 'tool_use')),
  )
  const result = await check()
  expect(result.ok).toBe(true)
  expect(requests).toHaveLength(2)
  expect((requests[1].body.messages as { role: string }[]).map(m => m.role)).toEqual(['user', 'assistant'])
})

test('every model gets the same fetch tool; only Haiku goes without server-side fallback', async () => {
  for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']) {
    const { requests } = mockApi(reply([fetched(), report()]))
    expect((await check(model)).ok).toBe(true)
    const tools = requests[0].body.tools as Record<string, unknown>[]
    expect(tools[0]).toEqual({
      type: 'web_fetch_20250910',
      name: 'web_fetch',
      max_uses: 2,
      allowed_domains: ['jobs.dou.ua'],
      max_content_tokens: 12_000,
    })
    expect(requests[0].body.fallbacks).toBe(model === 'claude-haiku-5-5' ? undefined : 'default')
  }
})

test('a malformed fetch call is a tool error, not a closed vacancy', async () => {
  const bad = () => reply([fetched(false, job.url, 'invalid_tool_input'), report({ found: false, items: [] })])
  const { requests } = mockApi(bad(), bad())
  expect(await check()).toEqual({ ok: false, message: uk.fit.toolFailed })
  expect(requests).toHaveLength(2)

  // Without a report it is still a tool error.
  mockApi(reply([fetched(false, job.url, 'invalid_tool_input'), text('…')], 'end_turn'))
  expect(await check()).toEqual({ ok: false, message: uk.fit.toolFailed })

  // A retry that loads the page wins over the earlier bad call.
  mockApi(bad(), reply([fetched(), report()]))
  expect((await check()).ok).toBe(true)

  // Other fetch errors still mean the page did not open.
  mockApi(reply([fetched(false, job.url, 'url_not_accessible'), report()]))
  expect(await check()).toEqual({ ok: false, message: uk.fit.unreachable })
})

test('a page that did not load is asked for once more; a second failure gives no comparison', async () => {
  const { requests } = mockApi(reply([fetched(false), report()]), reply([fetched(), report()]))
  const result = await check()
  expect(result.ok).toBe(true)
  expect(requests).toHaveLength(2)
  // Same conversation: the failed turn, then an error result for its report.
  const [, assistant, retry] = requests[1].body.messages as { role: string; content: { type: string; is_error?: boolean }[] }[]
  expect(assistant.role).toBe('assistant')
  expect(retry.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_report_fit', is_error: true })
  // Both attempts are billed, so both are in the cost.
  const single = await (async () => {
    mockApi(reply([fetched(), report()]))
    const r = await check()
    return r.ok ? r.fit.cost : 0
  })()
  expect(result.ok && result.fit.cost).toBeGreaterThan(single)

  const twice = mockApi(reply([fetched(false), report()]))
  expect(await check()).toEqual({ ok: false, message: uk.fit.unreachable })
  expect(twice.requests).toHaveLength(2)
})

test('a failed load without a report is retried with a plain request', async () => {
  const { requests } = mockApi(reply([fetched(false), text('Не вдалося.')], 'end_turn'), reply([fetched(), report()]))
  expect((await check()).ok).toBe(true)
  const last = (requests[1].body.messages as { role: string; content: unknown }[]).at(-1)
  expect(last).toEqual({ role: 'user', content: expect.stringContaining('could not be fetched') })
})

test('a page that loaded but is not the vacancy is not retried', async () => {
  const { requests } = mockApi(reply([fetched(), report({ found: false, items: [] })]))
  expect(await check()).toEqual({ ok: false, message: uk.fit.unreachable })
  expect(requests).toHaveLength(1)
})

test('cancelling during the pause before a retry stops at once', async () => {
  const { requests } = mockApi(reply([fetched(false), report()]))
  const controller = new AbortController()
  // The default 4 s pause: a wait that ignored the cancel would hold the result that long.
  const pending = checkFit({ apiKey: 'k', model: 'claude-sonnet-5-5', job, profile, signal: controller.signal })
  await new Promise(resolve => setTimeout(resolve, 50))
  const cancelledAt = performance.now()
  controller.abort()
  expect(await pending).toEqual({ ok: false, message: uk.fit.stopped })
  expect(performance.now() - cancelledAt).toBeLessThan(500)
  expect(requests).toHaveLength(1)
})

test('another page on the vacancy host is not the vacancy: retried, then no comparison', async () => {
  const listing = 'https://jobs.dou.ua/companies/acme/vacancies'
  const { requests } = mockApi(reply([fetched(true, listing), report()]))
  expect(await check()).toEqual({ ok: false, message: uk.fit.unreachable })
  expect(requests).toHaveLength(2)

  // The same page with a trailing slash and a tracking parameter is still the vacancy.
  mockApi(reply([fetched(true, `${job.url}/?utm_source=dou`), report()]))
  expect((await check()).ok).toBe(true)
})

test('the comparison adds its cost to the spend counter', async () => {
  mockApi(
    json(
      message([serverToolUse('web_fetch', { url: job.url }), fetched(), report()], 'tool_use', {
        input_tokens: 5000,
        output_tokens: 400,
      }),
    ),
  )
  const result = await check()
  // 5000 input × $2/M + 400 output × $10/M on Sonnet 5.5.
  expect(getSpend().usd).toBeCloseTo(0.014, 10)
  expect(result.ok && result.fit.cost).toBeCloseTo(0.014, 10)
})

test('refusal, no report, an empty report and endless pauses are reported', async () => {
  mockApi(json(message([text('no')], 'refusal')))
  expect(await check()).toEqual({ ok: false, message: uk.fit.refused })
  // Out of tokens: the report may be cut off mid-input, so it is not used.
  mockApi(reply([fetched(), report()], 'max_tokens'))
  expect(await check()).toEqual({ ok: false, message: uk.fit.noAnswer })
  mockApi(reply([fetched(), text('Готово.')], 'end_turn'))
  expect(await check()).toEqual({ ok: false, message: uk.fit.noAnswer })
  mockApi(reply([fetched(), report({ items: [] })]))
  expect(await check()).toEqual({ ok: false, message: uk.fit.empty })
  const { requests } = mockApi(json(message([text('…')], 'pause_turn')))
  expect(await check()).toEqual({ ok: false, message: uk.fit.noAnswer })
  expect(requests).toHaveLength(4)
})

test('API errors and cancelling', async () => {
  mockApi(apiError(401, 'authentication_error'))
  expect(await check()).toEqual({ ok: false, message: uk.errors.auth })
  mockApi(reply([fetched(), report()]))
  const controller = new AbortController()
  controller.abort()
  expect(await check('claude-sonnet-5-5', controller.signal)).toEqual({ ok: false, message: uk.fit.stopped })
})
