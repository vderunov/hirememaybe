import { describe, expect, test, vi } from 'vitest'
import type { SearchEvent } from '../../agent/search.ts'
import type { Criteria } from '../../criteria.ts'
import { uk } from '../../locales/uk.ts'
import type { Sources } from '../../sources.ts'
import { getSpend } from '../../spend.ts'
import { apiError, message, mockApi, serverToolUse, sse, text, toolUse } from '../../test/api.ts'
import { runSearch } from './search.ts'

const criteria: Criteria = { modes: ['keywords'], keywords: ['React'], prompt: '', profile: null }
const sources: Sources = {
  boards: { djinni: true, dou: true, solana: false, web3career: false },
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
  const promise = runSearch({ apiKey: 'k', model, criteria, sources, known: [], signal, onEvent: e => events.push(e) })
  return { events, promise, logs: () => events.flatMap(e => (e.type === 'log' ? [e.text] : [])) }
}

describe('runSearch', () => {
  test('streams with tools limited to the selected domains, caching, task budget and fallback', async () => {
    const { requests } = mockApi(done())
    const r = run()
    expect(await r.promise).toEqual({ ok: true, usage: expect.any(Object), opened: [], summary: 'Готово.', sources: [] })

    const body = requests[0].body as any
    expect(body.stream).toBe(true)
    expect(body.model).toBe('claude-sonnet-5-5')
    const domains = ['djinni.co', 'jobs.dou.ua', 'career.sigma.software']
    // Basic tools: a link read from code execution with the _20260209 ones cannot be opened in a later request.
    // max_uses counts over the whole run, which is one turn.
    expect(body.tools[0]).toMatchObject({ type: 'web_search_20250305', allowed_domains: domains, max_uses: 10 })
    expect(body.tools[1]).toMatchObject({ type: 'web_fetch_20250910', allowed_domains: domains, max_uses: 30 })
    expect(body.tools[2]).toMatchObject({ name: 'save_jobs', strict: true, eager_input_streaming: true })
    // Regression: the API rejects user_location with country UA (found in the first real run).
    expect(body.tools[0]).not.toHaveProperty('user_location')
    expect(body.max_tokens).toBe(64_000)
    expect(body.cache_control).toEqual({ type: 'ephemeral' })
    expect(body.output_config).toEqual({ effort: 'medium', task_budget: { type: 'tokens', total: 200_000 } })
    expect(body.fallbacks).toBe('default')
    expect(requests[0].headers.get('anthropic-beta')).toBe('task-budgets-2026-03-13,server-side-fallback-2026-07-01')
    expect(body.messages[0].content).toContain('Keywords: React')
    // No limit resets between requests any more, and no calls from code: the prompt says neither.
    expect(body.system).not.toContain('max_uses_exceeded')
    expect(body.system).not.toContain('code execution')
  })

  test('every model gets the same tools and prompt; only Haiku goes without fallback', async () => {
    const bodies = []
    for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']) {
      const { requests } = mockApi(done())
      await run(model).promise
      bodies.push(requests[0].body as any)
    }
    expect(new Set(bodies.map(b => JSON.stringify(b.tools))).size).toBe(1)
    expect(new Set(bodies.map(b => b.system)).size).toBe(1)
    expect(bodies.map(b => b.fallbacks)).toEqual([undefined, 'default', 'default'])
  })

  test('the summary keeps the web search citations of its text as sources', async () => {
    const cite = {
      type: 'web_search_result_location',
      url: 'https://djinni.co/jobs/1',
      title: 'Senior React',
      encrypted_index: 'x',
      cited_text: '…',
    }
    mockApi(sse(message([{ type: 'text', text: 'Почни з NerdySoft.', citations: [cite] } as never])))
    expect(await run().promise).toMatchObject({
      ok: true,
      summary: 'Почни з NerdySoft.',
      sources: [{ url: 'https://djinni.co/jobs/1', title: 'Senior React' }],
    })
  })

  test('out of tokens with no text to show is a cut-off, not a finished search', async () => {
    mockApi(sse(message([{ type: 'thinking', thinking: '', signature: 's' }], 'max_tokens')))
    expect(await run().promise).toMatchObject({ ok: false, message: uk.agent.cutOff })
  })

  test('an overloaded error event inside the stream retries the turn; other API errors do not', async () => {
    const overloaded = () =>
      new Response(
        `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { ...message([]), stop_reason: null } })}\n\n` +
          `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      )
    const { requests } = mockApi(overloaded(), done())
    const r = run()
    expect(await r.promise).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(requests).toHaveLength(2)
    expect(r.logs()).toEqual([uk.agent.retrying])

    const again = mockApi(overloaded())
    expect(await run().promise).toMatchObject({ ok: false, message: uk.errors.overloaded('Claude') })
    expect(again.requests).toHaveLength(3)

    const invalid = mockApi(
      new Response(
        `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { ...message([]), stop_reason: null } })}\n\n` +
          `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Bad tool input' } })}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    )
    const bad = run()
    expect(await bad.promise).toMatchObject({ ok: false, message: uk.errors.api(undefined, 'Bad tool input') })
    expect(invalid.requests).toHaveLength(1)
    expect(bad.logs()).toEqual([])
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
    expect(r.logs()).toEqual([uk.agent.saved(1, 1), uk.agent.savedNone])

    const second = (requests[1].body as any).messages
    expect(second).toHaveLength(3)
    expect(second[1].role).toBe('assistant')
    expect(second[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_save',
          content:
            'Saved 1. Not confirmed 1 (#1 in this call): no page you fetched in this run shows them, and search results do not count. Open their vacancy pages before you finish. Rejected 1 (invalid or not on an allowed source). Total saved in this run: 1.',
        },
      ],
    })
    expect((requests[2].body as any).messages[4].content[0].content).toBe('Saved 0. Total saved in this run: 1.')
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
    // Both turns reach the spend counter: 150 input × $2/M + 15 output × $10/M + 1000 cached × $0.1/M + 1 search × $0.01.
    expect(getSpend().usd).toBeCloseTo(0.01055, 10)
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

  test('a finished turn resets the retry count: drop, save, drop, drop, done succeeds', async () => {
    const dropped = () => new Response('', { status: 200, headers: { 'content-type': 'text/event-stream' } })
    const { requests } = mockApi(dropped(), save([]), dropped(), dropped(), done())
    const r = run()
    expect(await r.promise).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(requests).toHaveLength(5)
    expect(r.logs()).toEqual([uk.agent.retrying, uk.agent.savedNone, uk.agent.retrying, uk.agent.retrying])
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

  // message_start alone: the turn's input is known, its output is not.
  const startOnly = (usage: Record<string, number>) =>
    `event: message_start\ndata: ${JSON.stringify({
      type: 'message_start',
      message: { ...message([], 'end_turn', { output_tokens: 1, ...usage }), stop_reason: null },
    })}\n\n`

  test('a search stopped mid-turn counts the input that turn reported at its start', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(async (_: unknown, init?: RequestInit) => {
      const body = new ReadableStream({
        start(stream) {
          stream.enqueue(new TextEncoder().encode(startOnly({ input_tokens: 1000, cache_read_input_tokens: 2000 })))
          init!.signal!.addEventListener('abort', () => stream.error(new DOMException('aborted', 'AbortError')))
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const r = run('claude-sonnet-5-5', controller.signal)
    await vi.waitFor(() => expect(r.events.some(e => e.type === 'progress')).toBe(true))
    await new Promise(resolve => setTimeout(resolve, 20))
    controller.abort()
    const result = await r.promise
    expect(result).toMatchObject({ ok: true, stopped: true })
    expect(result.usage).toEqual({ input: 1000, output: 1, cacheWrite: 0, cacheRead: 2000, webSearches: 0, webFetches: 0 })
    expect(r.events.filter(e => e.type === 'usage')).toHaveLength(1)
    expect(getSpend().usd).toBeGreaterThan(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('a turn cut mid-stream is counted in part, then the retried turn in full', async () => {
    const cut = new Response(startOnly({ input_tokens: 1000 }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    mockApi(cut, done())
    const r = run()
    const result = await r.promise
    expect(result).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(result.usage).toMatchObject({ input: 1010, output: 6 })
    expect(r.logs()).toEqual([uk.agent.retrying])
  })

  test('stops after 20 turns', async () => {
    const { requests } = mockApi(sse(message([serverToolUse('web_search', { query: 'q' })], 'pause_turn')))
    expect(await run().promise).toMatchObject({ ok: true, early: true, summary: uk.agent.stoppedEarly(uk.agent.limits.turns, 0) })
    expect(requests).toHaveLength(20)
  })
})

describe('runSearch limits', () => {
  const savedTurn = (usage: Parameters<typeof message>[2]) =>
    sse(message([toolUse('save_jobs', { jobs: [] })], 'tool_use', usage))

  test.each([
    ['pages', { server_tool_use: { web_search_requests: 0, web_fetch_requests: 30 } }],
    ['searches', { server_tool_use: { web_search_requests: 10, web_fetch_requests: 0 } }],
    ['cost', { output_tokens: 200_000 }], // ≈ $2 on Sonnet 5.5, above its $1.60 ceiling
  ] as const)('stops before the next turn once %s reach the per-run limit, and names that limit', async (limit, usage) => {
    const { requests } = mockApi(savedTurn(usage), done())
    const r = await run().promise
    expect(requests).toHaveLength(1)
    expect(r).toMatchObject({ ok: true, early: true, summary: uk.agent.stoppedEarly(uk.agent.limits[limit], 0) })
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

  test('stops at the cost ceiling exactly, not a cent under it', async () => {
    // Sonnet 5.5: $10 per 1M output tokens and a $1.60 ceiling.
    const at = mockApi(savedTurn({ input_tokens: 0, output_tokens: 160_000 }), done())
    expect(await run().promise).toMatchObject({ summary: uk.agent.stoppedEarly(uk.agent.limits.cost, 0) })
    expect(at.requests).toHaveLength(1)

    const under = mockApi(savedTurn({ input_tokens: 0, output_tokens: 159_999 }), done())
    expect(await run().promise).toMatchObject({ summary: 'Готово.' })
    expect(under.requests).toHaveLength(2)
  })

  test('saves exactly 150 jobs in one run, cutting the call that would pass the limit', async () => {
    let n = 0
    const { requests } = mockApi(() => save(Array.from({ length: 29 }, () => vacancy(`https://jobs.dou.ua/v/${n++}`))))
    const r = run()
    expect(await r.promise).toMatchObject({ summary: uk.agent.stoppedEarly(uk.agent.limits.jobs, 150) })
    expect(requests).toHaveLength(6)
    expect(r.events.flatMap(e => (e.type === 'jobs' ? e.jobs : []))).toHaveLength(150)
    expect(r.logs().at(-1)).toBe(uk.agent.saved(5, 5))
  })

  test('stops after 150 jobs in one run', async () => {
    let n = 0
    const batch = () => save(Array.from({ length: 30 }, () => vacancy(`https://jobs.dou.ua/v/${n++}`)))
    const { requests } = mockApi(() => batch())
    const r = run()
    expect(await r.promise).toMatchObject({ summary: uk.agent.stoppedEarly(uk.agent.limits.jobs, 150) })
    expect(requests).toHaveLength(5)
    expect(r.events.flatMap(e => (e.type === 'jobs' ? e.jobs : []))).toHaveLength(150)
  })

  test('an unknown model falls back to the default cost ceiling', async () => {
    const { requests } = mockApi(savedTurn({ output_tokens: 200_000 }), done())
    expect(await run('mystery-model').promise).toMatchObject({ summary: uk.agent.stoppedEarly(uk.agent.limits.cost, 0) })
    expect(requests).toHaveLength(1)
  })

  test('a save_jobs call whose jobs is not a list saves nothing', async () => {
    const { requests } = mockApi(sse(message([toolUse('save_jobs', { jobs: 'all of them' })], 'tool_use')), done())
    const r = run()
    await r.promise
    expect(r.events.some(e => e.type === 'jobs')).toBe(false)
    expect((requests[1].body as any).messages.at(-1).content[0].content).toBe('Saved 0. Total saved in this run: 0.')
  })

  test('caps the agent summary at 600 characters', async () => {
    mockApi(done('я'.repeat(1000)))
    const r = await run().promise
    expect(r.ok && r.summary.length).toBe(600)
  })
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

  test('a job saved before its page was fetched is verified at the end of the run', async () => {
    mockApi(
      turn([], [vacancy('https://jobs.dou.ua/v/1'), vacancy('https://jobs.dou.ua/v/2')]),
      sse(message([fetched('https://jobs.dou.ua/v/2', 'React Dev'), text('Готово.')])),
    )
    const r = run()
    await r.promise
    expect(savedJobs(r.events).map(j => j.verified)).toEqual([false, false])
    expect(r.events.filter(e => e.type === 'verified')).toEqual([{ type: 'verified', urls: ['https://jobs.dou.ua/v/2'] }])
    expect(r.logs().at(-1)).toBe(uk.agent.rechecked(1))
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

test('save_jobs asks for postedAt and the prompt asks to report it', async () => {
  const { requests } = mockApi(done())
  await run().promise
  const body = requests[0].body as any
  const item = body.tools[2].input_schema.properties.jobs.items
  expect(item.required).toContain('postedAt')
  expect(item.properties.postedAt.description).toContain('YYYY-MM-DD')
  expect(body.system).toContain('publication date (postedAt)')
})
