import { describe, expect, test, vi } from 'vitest'
import type { SearchEvent } from '../../agent/search.ts'
import type { Criteria } from '../../criteria.ts'
import { uk } from '../../locales/uk.ts'
import type { Sources } from '../../sources.ts'
import { getSpend } from '../../spend.ts'
import { mockApi } from '../../test/api.ts'
import {
  call,
  openaiError,
  openPage,
  reasoning,
  refusal,
  response,
  say,
  search,
  stream,
  streamCut,
  streamError,
} from '../../test/openai.ts'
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
  postedAt: null,
  matchScore: 90,
  matchReason: 'Стек збігається.',
})

const done = (summary = 'Готово.') => stream(response([say(summary)]))
const save = (jobs: unknown[], callId = 'call_save', before: Record<string, unknown>[] = []) =>
  stream(response([...(before as never[]), call('save_jobs', { jobs }, callId)]))
const empty = () => new Response('', { status: 200, headers: { 'content-type': 'text/event-stream' } })

function run(model = 'gpt-6.2-sol', signal = new AbortController().signal) {
  const events: SearchEvent[] = []
  const promise = runSearch({ apiKey: 'k', model, criteria, sources, known: [], signal, onEvent: e => events.push(e) })
  return { events, promise, logs: () => events.flatMap(e => (e.type === 'log' ? [e.text] : [])) }
}

describe('runSearch with OpenAI', () => {
  test('streams statelessly, with web search limited to the selected domains and a strict save_jobs', async () => {
    const { requests } = mockApi(done())
    expect(await run().promise).toEqual({ ok: true, usage: expect.any(Object), opened: [], summary: 'Готово.', sources: [] })

    const body = requests[0].body as any
    expect(requests[0].url).toBe('https://api.openai.com/v1/responses')
    expect(body).toMatchObject({
      model: 'gpt-6.2-sol',
      stream: true,
      store: false,
      reasoning: { effort: 'medium' },
      max_output_tokens: 25_000,
      max_tool_calls: 14,
    })
    expect(body.tools[0]).toEqual({
      type: 'web_search',
      filters: { allowed_domains: ['djinni.co', 'jobs.dou.ua', 'career.sigma.software'] },
    })
    expect(body.tools[1]).toMatchObject({ type: 'function', name: 'save_jobs', strict: true })
    expect(body.tools[1].parameters.properties.jobs.items.required).toContain('postedAt')
    // Stable instructions first, as a developer message, so every turn shares the cached prefix.
    expect(body.input[0].role).toBe('developer')
    expect(body.input[0].content).toContain('publication date (postedAt)')
    expect(body.input[0].content).toContain('a vacancy counts as checked only if its page was opened')
    expect(body.input[0].content).not.toContain('max_uses_exceeded')
    expect(body.input[1].content).toContain('Keywords: React')
  })

  test('saved jobs are validated, verified against opened pages and reported back with the whole turn', async () => {
    const { requests } = mockApi(
      save(
        [
          vacancy('https://jobs.dou.ua/v/1'),
          vacancy('https://jobs.dou.ua/v/2'),
          vacancy('https://evil.example.org/phish'),
          vacancy('https://jobs.dou.ua/v/1'),
        ],
        'call_1',
        [
          reasoning(),
          say('Зберігаю DOU.'),
          openPage('https://jobs.dou.ua/v/1'),
          openPage('https://jobs.dou.ua/v/3', 'failed'),
          openPage(null),
        ],
      ),
      done('Знайшов 2.'),
    )
    const r = run()
    expect(await r.promise).toMatchObject({ ok: true, summary: 'Знайшов 2.' })

    const jobs = r.events.flatMap(e => (e.type === 'jobs' ? e.jobs : []))
    expect(jobs.map(j => [j.url, j.verified])).toEqual([
      ['https://jobs.dou.ua/v/1', true],
      ['https://jobs.dou.ua/v/2', false],
    ])
    expect(r.logs()).toContain(uk.agent.saved(2, 1))

    // The next turn resends the whole output (reasoning included, nothing is stored) plus the tool result.
    const input = (requests[1].body as any).input
    expect(input.map((i: any) => i.type ?? i.role)).toEqual([
      'developer',
      'user',
      'reasoning',
      'message',
      'web_search_call',
      'web_search_call',
      'web_search_call',
      'function_call',
      'function_call_output',
    ])
    // Regression: the SDK adds parsed_arguments (and parsed on text parts); the API rejects them as input.
    expect(JSON.stringify(input)).not.toMatch(/"parsed(_arguments)?"/)
    expect(input.at(-1)).toEqual({
      type: 'function_call_output',
      call_id: 'call_1',
      output: 'Saved 2. Rejected 1 (invalid or not on an allowed source). Total saved in this run: 2.',
    })
  })

  test('a job saved before the agent opened its page is verified at the end of the run', async () => {
    // Found on production: the agent saved vacancies, then opened their pages in a later turn.
    mockApi(
      save([vacancy('https://jobs.dou.ua/v/1'), vacancy('https://jobs.dou.ua/v/2')], 'call_1'),
      stream(response([openPage('https://jobs.dou.ua/v/2'), say('Готово.')])),
    )
    const r = run()
    await r.promise
    expect(r.events.filter(e => e.type === 'verified')).toEqual([{ type: 'verified', urls: ['https://jobs.dou.ua/v/2'] }])
    expect(r.logs().at(-1)).toBe(uk.agent.rechecked(1))
  })

  test('an unknown tool gets an error result', async () => {
    const { requests } = mockApi(stream(response([call('delete_everything', {}, 'call_x')])), done())
    await run().promise
    expect((requests[1].body as any).input.at(-1)).toEqual({
      type: 'function_call_output',
      call_id: 'call_x',
      output: 'Unknown tool',
    })
  })

  test('save_jobs arguments that do not parse retry the turn', async () => {
    const { requests } = mockApi(stream(response([call('save_jobs', '{"jobs": [')])), done())
    const r = run()
    expect(await r.promise).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(requests).toHaveLength(2)
    expect(r.logs()).toEqual([uk.agent.retrying])
  })

  test('logs searches, opened pages and failed searches', async () => {
    mockApi(
      stream(
        response([
          search('react kyiv'),
          search(undefined, 'completed', { queries: ['react', 'dou'] }),
          search(undefined),
          openPage('https://jobs.dou.ua/vacancies/feeds/?search=React'),
          search('broken', 'failed'),
          say('Готово.'),
        ]),
      ),
    )
    const r = run()
    await r.promise
    expect(r.logs()).toEqual([
      uk.agent.searching('react kyiv'),
      uk.agent.searching('react · dou'),
      uk.agent.opening('jobs.dou.ua/vacancies/feeds/?search=React'),
      uk.agent.searchFailed('failed'),
    ])
  })

  test('usage counts billed searches and opened pages, with cached input split out', async () => {
    mockApi(
      stream(
        response([search('a'), search('b'), openPage('https://jobs.dou.ua/v/1'), say('ok')], {
          usage: { input_tokens: 1000, output_tokens: 20, cached_tokens: 800 },
        }),
      ),
    )
    const r = await run().promise
    expect(r.usage).toEqual({ input: 200, output: 20, cacheWrite: 0, cacheRead: 800, webSearches: 2, webFetches: 1 })
  })

  test('the summary is only the text after the last tool activity', async () => {
    // Content parts other than text (a future part type) are skipped.
    const mixed = {
      ...say('  На DOU — **14** вакансій.  '),
      content: [{ type: 'output_text', text: '  На DOU — **14** вакансій.  ', annotations: [] }, { type: 'output_audio' }],
    }
    mockApi(stream(response([say('Тепер DOU.'), search('react'), reasoning(), mixed])))
    expect(await run().promise).toMatchObject({ ok: true, summary: 'На DOU — 14 вакансій.' })
  })

  test('the summary keeps its url citations as sources', async () => {
    const cited = {
      ...say('Почни з NerdySoft.'),
      content: [
        {
          type: 'output_text',
          text: 'Почни з NerdySoft.',
          annotations: [
            { type: 'url_citation', url: 'https://djinni.co/jobs/1', title: 'Senior React', start_index: 0, end_index: 5 },
            { type: 'file_citation', file_id: 'f', filename: 'x', index: 0 },
          ],
        },
      ],
    }
    mockApi(stream(response([cited])))
    expect(await run().promise).toMatchObject({
      ok: true,
      summary: 'Почни з NerdySoft.',
      sources: [{ url: 'https://djinni.co/jobs/1', title: 'Senior React' }],
    })
  })

  test('out of tokens: no text is a cut-off, partial text is the summary; the content filter is a refusal', async () => {
    mockApi(stream(response([reasoning()], { status: 'incomplete' })))
    expect(await run().promise).toMatchObject({ ok: false, message: uk.agent.cutOff })
    mockApi(stream(response([say('Частковий підсумок')], { status: 'incomplete' })))
    expect(await run().promise).toMatchObject({ ok: true, summary: 'Частковий підсумок' })
    const filteredResponse = {
      ...response([say('…')], { status: 'incomplete' }),
      incomplete_details: { reason: 'content_filter' },
    }
    mockApi(stream(filteredResponse as never))
    expect(await run().promise).toMatchObject({ ok: false, message: uk.agent.refused })
  })

  test('a server error event inside the stream retries the turn', async () => {
    const { requests } = mockApi(streamError(), done())
    const r = run()
    expect(await r.promise).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(requests).toHaveLength(2)
    expect(r.logs()).toEqual([uk.agent.retrying])
  })

  test('a refusal stops the search', async () => {
    mockApi(stream(response([refusal()])))
    expect(await run().promise).toMatchObject({ ok: false, message: uk.agent.refused })
  })

  test('a failed response shows the API message, or just the generic error', async () => {
    mockApi(stream(response([], { status: 'failed', error: { code: 'server_error', message: 'Something broke' } })))
    expect(await run().promise).toMatchObject({ ok: false, message: uk.errors.api(undefined, 'Something broke') })
    mockApi(stream(response([], { status: 'failed', error: { code: 'server_error' } })))
    expect(await run().promise).toMatchObject({ ok: false, message: uk.errors.api(undefined, undefined) })
  })

  test('a tool call in a response cut off by max_output_tokens is not run', async () => {
    const { requests } = mockApi(
      stream(response([call('save_jobs', { jobs: [vacancy('https://jobs.dou.ua/v/1')] })], { status: 'incomplete' })),
    )
    const r = run()
    expect(await r.promise).toMatchObject({ ok: false, message: uk.agent.cutOff })
    expect(r.events.some(e => e.type === 'jobs')).toBe(false)
    expect(requests).toHaveLength(1)
  })

  test('retries a dropped stream, then continues; gives up after two retries', async () => {
    const first = mockApi(empty(), empty(), done())
    const ok = run()
    expect(await ok.promise).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(first.requests).toHaveLength(3)
    expect(ok.logs()).toEqual([uk.agent.retrying, uk.agent.retrying])

    const second = mockApi(empty())
    expect(await run().promise).toMatchObject({ ok: false, message: uk.errors.unknown })
    expect(second.requests).toHaveLength(3)
  })

  test('a stream that ends without response.completed is a dropped stream: retried, then given up', async () => {
    // Regression: the SDK resolves such a stream with an in_progress response and no usage, once taken as done.
    const first = mockApi(streamCut([reasoning(), say('Готово наполовину.')]), done())
    const ok = run()
    expect(await ok.promise).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(first.requests).toHaveLength(2)
    expect(ok.logs()).toEqual([uk.agent.retrying])

    const second = mockApi(streamCut([say('Готово наполовину.')]))
    const failed = run()
    expect(await failed.promise).toMatchObject({ ok: false, message: uk.errors.unknown })
    expect(second.requests).toHaveLength(3)
    expect(failed.logs()).toEqual([uk.agent.retrying, uk.agent.retrying])
  })

  test('a finished turn resets the retry count: drop, save, drop, drop, done succeeds', async () => {
    const { requests } = mockApi(streamCut(), save([]), empty(), streamCut(), done())
    const r = run()
    expect(await r.promise).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(requests).toHaveLength(5)
    expect(r.logs()).toEqual([uk.agent.retrying, uk.agent.savedNone, uk.agent.retrying, uk.agent.retrying])
  })

  test('API errors are not retried by the loop and are described', async () => {
    const { requests } = mockApi(openaiError(401))
    expect(await run().promise).toMatchObject({ ok: false, message: uk.errors.auth })
    expect(requests).toHaveLength(1)
  })

  test('aborting returns what was found and marks the run as stopped', async () => {
    const controller = new AbortController()
    mockApi(() => {
      controller.abort()
      return new DOMException('aborted', 'AbortError')
    })
    expect(await run('gpt-6.2-sol', controller.signal).promise).toMatchObject({ ok: true, stopped: true })
  })

  test('a turn cut mid-stream reports no usage: only the searches it finished are counted', async () => {
    mockApi(streamCut([search('react'), openPage('https://djinni.co/jobs/1/')]), done())
    const r = run()
    const result = await r.promise
    expect(result).toMatchObject({ ok: true, summary: 'Готово.' })
    expect(result.usage).toEqual({ input: 10, output: 5, cacheWrite: 0, cacheRead: 0, webSearches: 1, webFetches: 1 })
    expect(r.events.filter(e => e.type === 'usage')).toHaveLength(2)
  })

  test('a search stopped after a finished web search counts that search', async () => {
    const controller = new AbortController()
    const cut = await streamCut([search('react')]).text()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_: unknown, init?: RequestInit) => {
        const body = new ReadableStream({
          start(stream) {
            stream.enqueue(new TextEncoder().encode(cut))
            init!.signal!.addEventListener('abort', () => stream.error(new DOMException('aborted', 'AbortError')))
          },
        })
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }),
    )
    const r = run('gpt-6.2-sol', controller.signal)
    await vi.waitFor(() => expect(r.logs().length).toBeGreaterThan(0))
    controller.abort()
    const result = await r.promise
    expect(result).toMatchObject({ ok: true, stopped: true })
    expect(result.usage).toMatchObject({ input: 0, output: 0, webSearches: 1 })
    expect(getSpend().usd).toBeGreaterThan(0)
  })

  test('stops after 20 turns', async () => {
    const { requests } = mockApi(() => save([]))
    expect(await run().promise).toMatchObject({ ok: true, early: true, summary: uk.agent.stoppedEarly(uk.agent.limits.turns, 0) })
    expect(requests).toHaveLength(20)
  })

  test('every turn adds to the spend counter', async () => {
    mockApi(
      save([], 'call_1', [search('react')]),
      stream(response([say('Готово.')], { usage: { input_tokens: 2000, output_tokens: 100, cached_tokens: 1000 } })),
    )
    await run().promise
    // Turn 1: 10 input × $2/M + 5 output × $10/M + 1 search × $0.01; turn 2: 1000 × $2/M + 100 × $10/M + 1000 × $0.1/M.
    expect(getSpend().usd).toBeCloseTo(0.01007 + 0.0031, 10)
  })

  test('stops when the run has used up its searches', async () => {
    const searches = Array.from({ length: 10 }, (_, i) => search(`q${i}`))
    const { requests } = mockApi(save([], 'call_1', searches))
    expect(await run().promise).toMatchObject({ ok: true, summary: uk.agent.stoppedEarly(uk.agent.limits.searches, 0) })
    expect(requests).toHaveLength(1)
  })

  test('progress: each turn reports its step, and items report phases as they start', async () => {
    // An item type the app does not know (a future tool) reports no phase.
    const other = { type: 'image_generation_call', id: 'ig_1', status: 'completed', result: null }
    mockApi(stream(response([reasoning(), search('react'), other, call('save_jobs', { jobs: [] })])), done())
    const r = run()
    await r.promise
    expect(r.events.filter(e => e.type === 'progress')).toEqual([
      { type: 'progress', phase: 'thinking', step: 1 },
      { type: 'progress', phase: 'thinking', step: 1 },
      { type: 'progress', phase: 'searching', step: 1 },
      { type: 'progress', phase: 'saving', step: 1 },
      { type: 'progress', phase: 'thinking', step: 2 },
      { type: 'progress', phase: 'writing', step: 2 },
    ])
  })
})

describe('runSearch limits with OpenAI', () => {
  test('stops once the run has opened 30 pages', async () => {
    const pages = Array.from({ length: 30 }, (_, i) => openPage(`https://jobs.dou.ua/v/${i}`))
    const { requests } = mockApi(save([], 'call_1', pages), done())
    expect(await run().promise).toMatchObject({ ok: true, early: true, summary: uk.agent.stoppedEarly(uk.agent.limits.pages, 0) })
    expect(requests).toHaveLength(1)
  })

  test('near the limits a request may make only as many tool calls as the run has left', async () => {
    const used = [
      ...Array.from({ length: 8 }, (_, i) => search(`q${i}`)),
      ...Array.from({ length: 25 }, (_, i) => openPage(`https://jobs.dou.ua/v/${i}`)),
    ]
    const { requests } = mockApi(save([], 'call_1', used), done())
    await run().promise
    // 2 searches and 5 pages are left.
    expect(requests.map(r => (r.body as any).max_tool_calls)).toEqual([14, 7])
  })

  test('keeps going under the page limit', async () => {
    const pages = Array.from({ length: 29 }, (_, i) => openPage(`https://jobs.dou.ua/v/${i}`))
    const { requests } = mockApi(save([], 'call_1', pages), done())
    expect(await run().promise).toMatchObject({ summary: 'Готово.' })
    expect(requests).toHaveLength(2)
  })

  test('stops at the cost ceiling exactly, not a cent under it', async () => {
    // GPT-6.2 Sol: $10 per 1M output tokens and a $1.60 ceiling.
    const costly = (output_tokens: number) =>
      stream(response([call('save_jobs', { jobs: [] })], { usage: { input_tokens: 0, output_tokens } }))
    const at = mockApi(costly(160_000), done())
    expect(await run().promise).toMatchObject({ summary: uk.agent.stoppedEarly(uk.agent.limits.cost, 0) })
    expect(at.requests).toHaveLength(1)

    const under = mockApi(costly(159_999), done())
    expect(await run().promise).toMatchObject({ summary: 'Готово.' })
    expect(under.requests).toHaveLength(2)
  })

  test('saves exactly 150 jobs in one run, cutting the call that would pass the limit', async () => {
    let n = 0
    const { requests } = mockApi(() =>
      save(
        Array.from({ length: 29 }, () => vacancy(`https://jobs.dou.ua/v/${n++}`)),
        `call_${n}`,
      ),
    )
    const r = run()
    expect(await r.promise).toMatchObject({ summary: uk.agent.stoppedEarly(uk.agent.limits.jobs, 150) })
    expect(requests).toHaveLength(6)
    expect(r.events.flatMap(e => (e.type === 'jobs' ? e.jobs : []))).toHaveLength(150)
    expect(r.logs().at(-1)).toBe(uk.agent.saved(5, 5))
  })
})
