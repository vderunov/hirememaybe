import assert from 'node:assert/strict'
import { describe, expect, test } from 'vitest'
import type { Criteria } from '../criteria.ts'
import { uk } from '../locales/uk.ts'
import type { Sources } from '../sources.ts'
import { apiError, message, mockApi, serverToolUse, sse, text, toolUse } from '../test/api.ts'
import { acceptJobs, isVerified, runSearch, type SearchEvent } from './search.ts'

// Sources as acceptJobs sees them: host plus the source URL.
const on = (...hosts: string[]) => hosts.map(host => ({ host, url: `https://${host}` }))

const job = (url: string, extra = {}) => ({
  url,
  title: 'React Dev',
  company: 'Acme',
  matchScore: 80,
  matchReason: 'ok',
  ...extra,
})

test('keeps jobs on allowed domains and subdomains only', () => {
  const { jobs, rejected } = acceptJobs(
    [
      job('https://djinni.co/jobs/1-react/'),
      job('https://www.djinni.co/jobs/2'),
      job('https://evil.com/phish'),
      job('javascript:alert(1)'),
    ],
    on('djinni.co'),
    new Set(),
  )
  assert.deepEqual(
    jobs.map(j => j.url),
    ['https://djinni.co/jobs/1-react', 'https://www.djinni.co/jobs/2'],
  )
  assert.equal(rejected, 2)
})

test('rejects lookalike domains', () => {
  const { jobs } = acceptJobs(
    [job('https://notdjinni.co/jobs/1'), job('https://djinni.co.evil.com/x')],
    on('djinni.co'),
    new Set(),
  )
  assert.equal(jobs.length, 0)
})

test('dedupes across calls and clamps fields', () => {
  const seen = new Set<string>()
  acceptJobs([job('https://jobs.dou.ua/a')], on('jobs.dou.ua'), seen)
  const { jobs } = acceptJobs(
    [job('https://jobs.dou.ua/a'), job('https://jobs.dou.ua/b', { matchScore: 250, title: 'x'.repeat(500), remote: 'yes' })],
    on('jobs.dou.ua'),
    seen,
  )
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].matchScore, 100)
  assert.equal(jobs[0].title.length, 140)
  assert.equal(jobs[0].remote, null)
})

test('drops jobs without a title; keeps a job whose page does not name the employer', () => {
  const { jobs } = acceptJobs(
    [
      { url: 'https://jobs.dou.ua/a', title: ' ', company: 'A' },
      { url: 'https://jobs.dou.ua/b', title: 'React Dev' },
    ],
    on('jobs.dou.ua'),
    new Set(),
  )
  assert.deepEqual(
    jobs.map(j => [j.url, j.company]),
    [['https://jobs.dou.ua/b', '']],
  )
})

test('tolerates malformed tool input', () => {
  assert.deepEqual(acceptJobs([null, 'nope', 42], on('jobs.dou.ua'), new Set()), { jobs: [], rejected: 3 })
  const { jobs, rejected } = acceptJobs(
    [
      { url: 42, title: 'T', company: 'C' },
      { url: 'https://jobs.dou.ua/x', title: 'T', company: 'C', matchScore: 'high', matchReason: '' },
    ],
    on('jobs.dou.ua'),
    new Set(),
  )
  assert.equal(rejected, 1)
  assert.equal(jobs[0].matchScore, 0)
  assert.equal(jobs[0].matchReason, '')
  assert.equal(jobs[0].location, null)
})

const criteria: Criteria = { modes: ['keywords'], keywords: ['React'], prompt: '', profile: null }
const sources: Sources = {
  boards: { djinni: true, dou: true },
  custom: ['https://career.sigma.software'],
  resolved: {},
  lastSearched: {},
  top50: { on: false, types: [] },
}

const vacancy = (url: string, title = 'React Dev') => ({
  url,
  title,
  company: 'Acme',
  location: 'Kyiv',
  remote: true,
  seniority: 'senior',
  salary: '$4000',
  matchScore: 90,
  matchReason: 'Стек збігається.',
})

const done = (summary = 'Готово.') => sse(message([text(summary)]))
const save = (jobs: unknown[], id = 'toolu_save') => sse(message([toolUse('save_jobs', { jobs }, id)], 'tool_use'))

function run(model = 'claude-sonnet-5-5', signal = new AbortController().signal) {
  const events: SearchEvent[] = []
  const promise = runSearch({ apiKey: 'k', model, criteria, sources, signal, onEvent: e => events.push(e) })
  return { events, promise, logs: () => events.flatMap(e => (e.type === 'log' ? [e.text] : [])) }
}

describe('runSearch', () => {
  test('streams with tools limited to the selected domains, caching, task budget and fallback', async () => {
    const { requests } = mockApi(done())
    const r = run()
    expect(await r.promise).toEqual({ ok: true, usage: expect.any(Object), summary: 'Готово.' })

    const body = requests[0].body as any
    expect(body.stream).toBe(true)
    expect(body.model).toBe('claude-sonnet-5-5')
    const domains = ['djinni.co', 'jobs.dou.ua', 'career.sigma.software']
    expect(body.tools[0]).toMatchObject({ type: 'web_search_20260209', allowed_domains: domains, max_uses: 4 })
    expect(body.tools[1]).toMatchObject({ type: 'web_fetch_20260209', allowed_domains: domains, max_uses: 10 })
    expect(body.tools[2]).toMatchObject({ name: 'save_jobs', strict: true, eager_input_streaming: true })
    // Regression: the API rejects user_location with country UA (found in the first real run).
    expect(body.tools[0]).not.toHaveProperty('user_location')
    expect(body.max_tokens).toBe(16_000)
    expect(body.cache_control).toEqual({ type: 'ephemeral' })
    expect(body.output_config).toEqual({ effort: 'medium', task_budget: { type: 'tokens', total: 200_000 } })
    expect(body.fallbacks).toBe('default')
    expect(requests[0].headers.get('anthropic-beta')).toBe('task-budgets-2026-03-13,server-side-fallback-2026-07-01')
    expect(body.messages[0].content).toContain('Keywords: React')
  })

  test('Haiku uses the basic web tools and no fallback', async () => {
    const { requests } = mockApi(done())
    await run('claude-haiku-5-5').promise
    const body = requests[0].body as any
    expect(body.tools[0].type).toBe('web_search_20250305')
    expect(body.tools[1].type).toBe('web_fetch_20250910')
    expect(body.fallbacks).toBeUndefined()
    expect(requests[0].headers.get('anthropic-beta')).toBe('task-budgets-2026-03-13')
  })

  test('saved jobs are validated, emitted, and reported back to the model', async () => {
    const { requests } = mockApi(
      save([vacancy('https://jobs.dou.ua/v/1'), vacancy('https://evil.example.org/phish'), vacancy('https://jobs.dou.ua/v/1')]),
      save([vacancy('https://jobs.dou.ua/v/1')], 'toolu_save2'),
      done('Знайшов 1.'),
    )
    const r = run()
    expect(await r.promise).toMatchObject({ ok: true, summary: 'Знайшов 1.' })

    const jobEvents = r.events.filter(e => e.type === 'jobs')
    expect(jobEvents).toHaveLength(1)
    expect(jobEvents[0]).toMatchObject({ jobs: [{ url: 'https://jobs.dou.ua/v/1', host: 'jobs.dou.ua', matchScore: 90 }] })
    // Second call repeats a known job: nothing new is emitted, but the log still reports it.
    // No page was fetched in this mock, so the job cannot be verified.
    expect(r.logs()).toEqual([uk.agent.saved(1, 1), uk.agent.saved(0)])

    const second = (requests[1].body as any).messages
    expect(second).toHaveLength(3)
    expect(second[1].role).toBe('assistant')
    expect(second[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_save',
          content: 'Saved 1. Rejected 1 (invalid or not on an allowed source).',
        },
      ],
    })
    expect((requests[2].body as any).messages[4].content[0].content).toBe('Saved 0.')
  })

  test('an unknown tool gets an error result', async () => {
    const { requests } = mockApi(sse(message([toolUse('delete_everything', {}, 'toolu_x')], 'tool_use')), done())
    await run().promise
    expect((requests[1].body as any).messages[2].content).toEqual([
      { type: 'tool_result', tool_use_id: 'toolu_x', is_error: true, content: 'Unknown tool' },
    ])
  })

  test('logs server tool activity and failures', async () => {
    mockApi(
      sse(
        message(
          [
            serverToolUse('web_search', { query: 'react kyiv' }, 'srvtoolu_1'),
            { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [] },
            serverToolUse('web_search', {}, 'srvtoolu_2'),
            {
              type: 'web_search_tool_result',
              tool_use_id: 'srvtoolu_2',
              content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' },
            },
            serverToolUse('web_fetch', { url: 'https://jobs.dou.ua/vacancies/feeds/?search=React' }, 'srvtoolu_3'),
            {
              type: 'web_fetch_tool_result',
              tool_use_id: 'srvtoolu_3',
              content: {
                type: 'web_fetch_result',
                url: 'https://jobs.dou.ua/vacancies/feeds/?search=React',
                content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'rss' } },
              },
            },
            serverToolUse('web_fetch', {}, 'srvtoolu_4'),
            {
              type: 'web_fetch_tool_result',
              tool_use_id: 'srvtoolu_4',
              content: { type: 'web_fetch_tool_error', error_code: 'url_not_accessible' },
            },
            text('Готово.'),
          ],
          'end_turn',
        ),
      ),
    )
    const r = run()
    await r.promise
    expect(r.logs()).toEqual([
      uk.agent.searching('react kyiv'),
      uk.agent.searchFailed('max_uses_exceeded'),
      uk.agent.opening('jobs.dou.ua/vacancies/feeds/?search=React'),
      uk.agent.pageFailed('url_not_accessible'),
    ])
  })

  test('resumes a paused turn and accumulates usage across turns', async () => {
    const paused = message([serverToolUse('web_fetch', { url: 'https://djinni.co/jobs/' })], 'pause_turn', {
      input_tokens: 100,
      output_tokens: 10,
      cache_read_input_tokens: 1000,
      server_tool_use: { web_search_requests: 1, web_fetch_requests: 1 },
    })
    const { requests } = mockApi(sse(paused), sse(message([text('Готово.')], 'end_turn', { input_tokens: 50, output_tokens: 5 })))
    const r = run()
    const result = await r.promise

    expect(requests).toHaveLength(2)
    expect((requests[1].body as any).messages).toHaveLength(2)
    expect((requests[1].body as any).messages[1].role).toBe('assistant')
    const usages = r.events.flatMap(e => (e.type === 'usage' ? [e.usage] : []))
    expect(usages).toHaveLength(2)
    expect(usages[1]).toEqual({ input: 150, output: 15, cacheWrite: 0, cacheRead: 1000, webSearches: 1, webFetches: 1 })
    expect(result.usage).toEqual(usages[1])
  })

  test('refusal stops the search', async () => {
    mockApi(sse(message([], 'refusal')))
    expect(await run().promise).toMatchObject({ ok: false, message: uk.agent.refused })
  })

  test('a tool call cut off by max_tokens is not run', async () => {
    const { requests } = mockApi(
      sse(message([toolUse('save_jobs', { jobs: [vacancy('https://jobs.dou.ua/v/1')] })], 'max_tokens')),
    )
    const r = run()
    expect(await r.promise).toMatchObject({ ok: false, message: uk.agent.cutOff })
    expect(r.events.some(e => e.type === 'jobs')).toBe(false)
    expect(requests).toHaveLength(1)
  })

  test('a plain text answer cut off by max_tokens is returned as the summary', async () => {
    mockApi(sse(message([text('  Частковий підсумок  ')], 'max_tokens')))
    expect(await run().promise).toMatchObject({ ok: true, summary: 'Частковий підсумок' })
  })

  test('retries a dropped stream, then continues', async () => {
    const dropped = () => new Response('', { status: 200, headers: { 'content-type': 'text/event-stream' } })
    const { requests } = mockApi(dropped(), dropped(), done())
    const r = run()
    expect(await r.promise).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(requests).toHaveLength(3)
    expect(r.logs()).toEqual([uk.agent.retrying, uk.agent.retrying])
  })

  test('gives up after two retries of the same turn', async () => {
    const { requests } = mockApi(new Response('', { status: 200, headers: { 'content-type': 'text/event-stream' } }))
    const r = run()
    expect(await r.promise).toMatchObject({ ok: false, message: uk.errors.unknown })
    expect(requests).toHaveLength(3)
    expect(r.logs()).toEqual([uk.agent.retrying, uk.agent.retrying])
  })

  test('API errors are not retried by the loop and are described', async () => {
    const { requests } = mockApi(apiError(401, 'authentication_error'))
    expect(await run().promise).toMatchObject({ ok: false, message: uk.errors.auth })
    expect(requests).toHaveLength(1)
  })

  test('aborting returns what was found and marks the run as stopped', async () => {
    mockApi(done())
    const controller = new AbortController()
    controller.abort()
    expect(await run('claude-sonnet-5-5', controller.signal).promise).toMatchObject({
      ok: true,
      summary: uk.agent.stopped,
      stopped: true,
    })
  })

  test('stops after 20 turns', async () => {
    const { requests } = mockApi(sse(message([serverToolUse('web_search', { query: 'q' })], 'pause_turn')))
    expect(await run().promise).toMatchObject({ ok: true, summary: uk.agent.turnLimit })
    expect(requests).toHaveLength(20)
  })
})

describe('runSearch limits', () => {
  const savedTurn = (usage: Parameters<typeof message>[2]) =>
    sse(message([toolUse('save_jobs', { jobs: [] })], 'tool_use', usage))

  test.each([
    ['page fetches', { server_tool_use: { web_search_requests: 0, web_fetch_requests: 30 } }],
    ['web searches', { server_tool_use: { web_search_requests: 10, web_fetch_requests: 0 } }],
    ['cost', { output_tokens: 200_000 }], // ≈ $2 on Sonnet 5.5, above its $1.60 ceiling
  ])('stops before the next turn once %s reach the per-run limit', async (_, usage) => {
    const { requests } = mockApi(savedTurn(usage), done())
    const r = await run().promise
    expect(requests).toHaveLength(1)
    expect(r).toMatchObject({ ok: true, summary: uk.agent.limitReached })
  })

  test('keeps going while under every limit', async () => {
    const { requests } = mockApi(savedTurn({ server_tool_use: { web_search_requests: 9, web_fetch_requests: 29 } }), done())
    expect(await run().promise).toMatchObject({ summary: 'Готово.' })
    expect(requests).toHaveLength(2)
  })

  test('accepts at most 30 jobs per save_jobs call', async () => {
    const many = Array.from({ length: 40 }, (_, i) => vacancy(`https://jobs.dou.ua/v/${i}`))
    mockApi(save(many), done())
    const r = run()
    await r.promise
    const jobs = r.events.flatMap(e => (e.type === 'jobs' ? e.jobs : []))
    expect(jobs).toHaveLength(30)
  })

  test('stops after 150 jobs in one run', async () => {
    let n = 0
    const batch = () => save(Array.from({ length: 30 }, () => vacancy(`https://jobs.dou.ua/v/${n++}`)))
    const { requests } = mockApi(() => batch())
    const r = run()
    expect(await r.promise).toMatchObject({ summary: uk.agent.limitReached })
    expect(requests).toHaveLength(5)
    expect(r.events.flatMap(e => (e.type === 'jobs' ? e.jobs : []))).toHaveLength(150)
  })

  test('an unknown model falls back to the default cost ceiling', async () => {
    const { requests } = mockApi(savedTurn({ output_tokens: 200_000 }), done())
    expect(await run('mystery-model').promise).toMatchObject({ summary: uk.agent.limitReached })
    expect(requests).toHaveLength(1)
  })

  test('a save_jobs call whose jobs is not a list saves nothing', async () => {
    const { requests } = mockApi(sse(message([toolUse('save_jobs', { jobs: 'all of them' })], 'tool_use')), done())
    const r = run()
    await r.promise
    expect(r.events.some(e => e.type === 'jobs')).toBe(false)
    expect((requests[1].body as any).messages.at(-1).content[0].content).toBe('Saved 0.')
  })

  test('caps the agent summary at 600 characters', async () => {
    mockApi(done('я'.repeat(1000)))
    const r = await run().promise
    expect(r.ok && r.summary.length).toBe(600)
  })
})

describe('acceptJobs on multi-tenant job hosts', () => {
  const lever = [{ host: 'jobs.lever.co', url: 'https://jobs.lever.co/acme' }]

  test('keeps only jobs under the source path', () => {
    const { jobs, rejected } = acceptJobs(
      [
        job('https://jobs.lever.co/acme/123'),
        job('https://jobs.lever.co/acme'),
        job('https://jobs.lever.co/evil/1'),
        job('https://jobs.lever.co/acmeevil/1'),
        job('https://x.jobs.lever.co/acme/1'),
      ],
      lever,
      new Set(),
    )
    expect(jobs.map(j => j.url)).toEqual(['https://jobs.lever.co/acme/123', 'https://jobs.lever.co/acme'])
    expect(rejected).toBe(3)
  })

  test('a tenant subdomain is matched exactly, not its siblings', () => {
    const { jobs } = acceptJobs(
      [job('https://acme.bamboohr.com/careers/1'), job('https://evil.bamboohr.com/careers/1')],
      [{ host: 'acme.bamboohr.com', url: 'https://acme.bamboohr.com' }],
      new Set(),
    )
    expect(jobs.map(j => j.host)).toEqual(['acme.bamboohr.com'])
  })
})

test('shorten cuts at a word boundary and marks the cut', async () => {
  const { shorten } = await import('./search.ts')
  expect(shorten('short', 10)).toBe('short')
  expect(shorten('narrow the search to React Developer roles', 30)).toBe('narrow the search to React…')
  // One long word: cut inside it rather than drop almost everything.
  expect(shorten('x'.repeat(40), 10)).toBe(`${'x'.repeat(9)}…`)
})

describe('verification of saved jobs', () => {
  const fetched = (url: string, text: string, retrieved_at: string | null = new Date().toISOString()) => ({
    type: 'web_fetch_tool_result',
    tool_use_id: 'srvtoolu_f',
    content: {
      type: 'web_fetch_result',
      url,
      retrieved_at,
      content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: text } },
    },
  })
  const turn = (blocks: Record<string, unknown>[], jobs: unknown[]) =>
    sse(message([...(blocks as never[]), toolUse('save_jobs', { jobs })], 'tool_use'))
  const savedJobs = (events: SearchEvent[]) => events.flatMap(e => (e.type === 'jobs' ? e.jobs : []))

  test('jobs linked from a freshly fetched feed are verified; others are not', async () => {
    mockApi(
      turn(
        [
          fetched(
            'https://jobs.dou.ua/vacancies/feeds/?search=React',
            'Senior React <link>https://jobs.dou.ua/companies/acme/vacancies/1/</link>',
          ),
        ],
        [vacancy('https://jobs.dou.ua/companies/acme/vacancies/1/'), vacancy('https://jobs.dou.ua/companies/other/vacancies/2/')],
      ),
      done(),
    )
    const r = run()
    await r.promise
    expect(savedJobs(r.events).map(j => [j.url, j.verified])).toEqual([
      ['https://jobs.dou.ua/companies/acme/vacancies/1', true],
      ['https://jobs.dou.ua/companies/other/vacancies/2', false],
    ])
    expect(r.logs()).toContain(uk.agent.saved(2, 1))
  })

  test('a fetched PDF has no text to match; a missing retrieved_at counts as fetched now', async () => {
    const pdf = {
      type: 'web_fetch_tool_result',
      tool_use_id: 'srvtoolu_pdf',
      content: {
        type: 'web_fetch_result',
        url: 'https://jobs.dou.ua/brochure.pdf',
        retrieved_at: null,
        content: { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0x' } },
      },
    }
    mockApi(
      turn(
        [pdf, fetched('https://jobs.dou.ua/v/1', '', null)],
        [vacancy('https://jobs.dou.ua/v/1'), vacancy('https://jobs.dou.ua/v/2')],
      ),
      done(),
    )
    const r = run()
    await r.promise
    expect(savedJobs(r.events).map(j => j.verified)).toEqual([true, false])
  })

  test('an old cached copy of the vacancy page does not count', async () => {
    mockApi(
      turn([fetched('https://jobs.dou.ua/v/1', 'React Dev', '2026-10-01T00:00:00Z')], [vacancy('https://jobs.dou.ua/v/1')]),
      done(),
    )
    const r = run()
    await r.promise
    expect(savedJobs(r.events)[0].verified).toBe(false)
  })
})

describe('isVerified', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')
  // Same normalization collectPages applies to fetched text.
  const page = (url: string, text = '', retrievedAt = now) => ({
    url,
    text: text.toLowerCase().replace(/\s+/g, ' '),
    retrievedAt,
  })

  test('the vacancy page itself, fetched fresh', () => {
    expect(isVerified({ url: 'https://acme.com/jobs/1', title: 'Dev' }, [page('https://ACME.com/jobs/1/')], now)).toBe(true)
  })

  test('a listing that names the job title (8+ characters) or links its path', () => {
    const job = { url: 'https://djinni.co/jobs/841234-senior-react', title: 'Senior Front-end Developer (React)' }
    expect(
      isVerified(job, [page('https://djinni.co/jobs/?q=react', 'list: Senior Front-end   Developer (React) · Remote')], now),
    ).toBe(true)
    expect(isVerified(job, [page('https://djinni.co/jobs/', 'see /jobs/841234-senior-react for more')], now)).toBe(true)
    expect(isVerified({ url: 'https://a.com/', title: 'Dev' }, [page('https://a.com/list', 'dev / and more')], now)).toBe(false)
  })

  test('stale pages and pages without the job do not count', () => {
    const job = { url: 'https://acme.com/jobs/1', title: 'Senior React Developer' }
    const fourDaysAgo = now - 4 * 24 * 60 * 60 * 1000
    expect(isVerified(job, [page('https://acme.com/jobs/1', '', fourDaysAgo)], now)).toBe(false)
    expect(isVerified(job, [page('https://acme.com/jobs', 'nothing here')], now)).toBe(false)
    expect(isVerified(job, [page('not a url', 'nothing')], now)).toBe(false)
    expect(isVerified(job, [], now)).toBe(false)
  })
})

describe('progress', () => {
  test('phaseOf maps block starts to what the agent is doing', async () => {
    const { phaseOf } = await import('./search.ts')
    expect(phaseOf({ type: 'thinking' })).toBe('thinking')
    expect(phaseOf({ type: 'redacted_thinking' })).toBe('thinking')
    expect(phaseOf({ type: 'server_tool_use', name: 'web_search' })).toBe('searching')
    expect(phaseOf({ type: 'server_tool_use', name: 'web_fetch' })).toBe('fetching')
    expect(phaseOf({ type: 'server_tool_use', name: 'code_execution' })).toBe('fetching')
    expect(phaseOf({ type: 'tool_use', name: 'save_jobs' })).toBe('saving')
    expect(phaseOf({ type: 'text' })).toBe('writing')
    expect(phaseOf({ type: 'web_fetch_tool_result' })).toBeNull()
  })

  test('each turn reports its step, and block starts report phases as they stream', async () => {
    mockApi(
      sse(
        message([serverToolUse('web_fetch', { url: 'https://jobs.dou.ua/x' }), toolUse('save_jobs', { jobs: [] })], 'tool_use'),
      ),
      done(),
    )
    const r = run()
    await r.promise
    const progress = r.events.flatMap(e => (e.type === 'progress' ? [`${e.step}:${e.phase}`] : []))
    expect(progress).toEqual(['1:thinking', '1:fetching', '1:saving', '2:thinking', '2:writing'])
  })
})

test('the summary is only the text after the last tool activity', async () => {
  mockApi(
    sse(
      message([
        text('Now SoftServe via search.'),
        serverToolUse('web_search', { query: 'SoftServe React' }),
        text('Сторінка SoftServe заблокована.'),
        text('На DOU — 14 вакансій.'),
      ]),
    ),
  )
  const r = await run().promise
  expect(r.ok && r.summary).toBe('Сторінка SoftServe заблокована.\n\nНа DOU — 14 вакансій.')
})

test('acceptJobs keeps a valid publication date and drops anything else', () => {
  const { jobs } = acceptJobs(
    [
      job('https://jobs.dou.ua/a', { postedAt: '2026-11-28' }),
      job('https://jobs.dou.ua/b', { postedAt: '3 days ago' }),
      job('https://jobs.dou.ua/c'),
    ],
    on('jobs.dou.ua'),
    new Set(),
  )
  expect(jobs.map(j => j.postedAt)).toEqual(['2026-11-28', null, null])
})

test('save_jobs asks for postedAt and the prompt asks to report it', async () => {
  const { requests } = mockApi(done())
  await run().promise
  const body = requests[0].body as any
  const item = body.tools[2].input_schema.properties.jobs.items
  expect(item.required).toContain('postedAt')
  expect(item.properties.postedAt.description).toContain('YYYY-MM-DD')
  expect(body.system).toContain('publication date (postedAt)')
})

test('with only the Top-50 source, DOU jobs of other companies are rejected', () => {
  const target = { host: 'jobs.dou.ua', url: 'https://jobs.dou.ua', top50: ['softserve'] }
  const { jobs, rejected } = acceptJobs(
    [job('https://jobs.dou.ua/companies/softserve/vacancies/1/'), job('https://jobs.dou.ua/companies/small-co/vacancies/2/')],
    [target],
    new Set(),
  )
  expect(jobs.map(j => j.url)).toEqual(['https://jobs.dou.ua/companies/softserve/vacancies/1'])
  expect(rejected).toBe(1)
})
