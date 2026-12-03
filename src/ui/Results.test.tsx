import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Job } from '../agent/search.ts'
import { emptyUsage } from '../lib/cost.ts'
import { uk } from '../locales/uk.ts'
import { addFound } from '../tracker.ts'
import type { FitCheck } from './FitPanel.tsx'
import { Results, type RunState } from './Results.tsx'

const noFit: FitCheck = { profile: null, ready: true, cost: '$0.02', run: vi.fn(), goTo: vi.fn(), confirm: vi.fn() }

beforeEach(() => {
  // jsdom has no Element.scrollTo.
  Element.prototype.scrollTo = vi.fn()
})

const job = (url: string, patch: Partial<Job> = {}): Job => ({
  url,
  host: new URL(url).hostname,
  title: 'React Dev',
  company: 'Acme',
  location: null,
  remote: null,
  seniority: null,
  salary: null,
  matchScore: 50,
  matchReason: '',
  verified: true,
  postedAt: null,
  ...patch,
})

const run = (patch: Partial<RunState> = {}): RunState => ({
  status: 'done',
  jobs: [],
  seen: [],
  log: [],
  usage: emptyUsage(),
  model: 'claude-sonnet-5-5',
  startedAt: 0,
  ...patch,
})

const progress = () => document.querySelector<HTMLElement>('p[class*=progress]')
// Only the phase is a live region; the step and the timer next to it are not announced.
const announcedPhase = () => progress()!.querySelector('[role=status]')!.textContent

function setup(state: RunState, tracker = {}) {
  const onStop = vi.fn()
  const onStatus = vi.fn()
  render(<Results run={state} tracker={tracker} fitCheck={noFit} onStop={onStop} onStatus={onStatus} />)
  return { onStop, onStatus }
}

test('running: log, working cursor, stop button, no empty message', async () => {
  const { onStop } = setup(
    run({ status: 'running', log: [{ text: 'a' }, { text: 'b', tone: 'ok' }, { text: 'c', tone: 'warn' }] }),
  )
  const log = screen.getByRole('log')
  expect(log.getAttribute('aria-live')).toBe('off')
  expect(within(log).getByText('b').dataset.tone).toBe('ok')
  expect(within(log).getByText('c').dataset.tone).toBe('warn')
  expect(progress()!.textContent).toContain(uk.results.working)
  expect(screen.queryByText(uk.results.empty)).toBeNull()
  // No "found 0" while the agent is still looking.
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(uk.results.searching)
  expect(Element.prototype.scrollTo).toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: uk.results.stop }))
  expect(onStop).toHaveBeenCalledOnce()
})

test('done without jobs: empty message, summary, no tokens line', () => {
  setup(run({ summary: 'Нічого.' }))
  expect(screen.getByText(uk.results.empty)).toBeTruthy()
  expect(screen.getByText('Нічого.')).toBeTruthy()
  expect(screen.queryByText(new RegExp(uk.results.tokens))).toBeNull()
  expect(screen.queryByRole('button', { name: uk.results.stop })).toBeNull()
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(`${uk.results.foundBefore}0${uk.results.foundAfter(0)}`)
})

test('cited sources under the summary are links that open in a new tab; none, no line', () => {
  setup(
    run({
      summary: 'Почни з NerdySoft.',
      sources: [
        { url: 'https://djinni.co/jobs/1', title: 'Senior React' },
        { url: 'https://jobs.dou.ua/v/2', title: 'jobs.dou.ua' },
      ],
    }),
  )
  expect(screen.getByText(uk.results.sources, { exact: false })).toBeTruthy()
  const links = ['Senior React', 'jobs.dou.ua'].map(name => screen.getByRole('link', { name }) as HTMLAnchorElement)
  expect(links.map(a => a.href)).toEqual(['https://djinni.co/jobs/1', 'https://jobs.dou.ua/v/2'])
  for (const a of links) {
    expect(a.target).toBe('_blank')
    expect(a.rel).toBe('noopener noreferrer')
  }
  cleanup()
  setup(run({ summary: 'Нічого.', sources: [] }))
  expect(screen.queryByText(uk.results.sources, { exact: false })).toBeNull()
})

test('error: shows the message instead of the empty state', () => {
  setup(run({ status: 'error', message: 'Ключ недійсний' }))
  expect(screen.getByText('Ключ недійсний')).toBeTruthy()
  expect(screen.queryByText(uk.results.empty)).toBeNull()
  // Nothing saved: the heading says the search failed, not "found 0".
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(uk.results.failed)
})

test('an error after some jobs were saved keeps the count in the heading', () => {
  setup(run({ status: 'error', message: 'Boom', jobs: [job('https://jobs.dou.ua/1')] }))
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(`${uk.results.foundBefore}1${uk.results.foundAfter(1)}`)
})

test('a running search with saved jobs shows the live count', () => {
  setup(run({ status: 'running', jobs: [job('https://jobs.dou.ua/1')] }))
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(`${uk.results.foundBefore}1${uk.results.foundAfter(1)}`)
})

test('a stopped search that saved jobs keeps the count in the heading', () => {
  setup(run({ stopped: true, jobs: [job('https://jobs.dou.ua/1')] }))
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(`${uk.results.foundBefore}1${uk.results.foundAfter(1)}`)
})

test('"search further" shows on a finished search that has more to give, and runs it', async () => {
  const onMore = vi.fn()
  const { rerender } = render(
    <Results run={run()} tracker={{}} fitCheck={noFit} onStop={vi.fn()} onMore={onMore} onStatus={vi.fn()} />,
  )
  await userEvent.click(screen.getByRole('button', { name: uk.results.more }))
  expect(onMore).toHaveBeenCalledOnce()
  expect(screen.getByText(uk.results.moreHint)).toBeTruthy()
  // Not while running, not after an error, not when there is nothing to continue.
  for (const state of [run({ status: 'running' }), run({ status: 'error', message: 'x' })]) {
    rerender(<Results run={state} tracker={{}} fitCheck={noFit} onStop={vi.fn()} onMore={onMore} onStatus={vi.fn()} />)
    expect(screen.queryByRole('button', { name: uk.results.more })).toBeNull()
  }
  rerender(<Results run={run()} tracker={{}} fitCheck={noFit} onStop={vi.fn()} onStatus={vi.fn()} />)
  expect(screen.queryByRole('button', { name: uk.results.more })).toBeNull()
})

test('a finished search says the list is not complete; a running or failed one does not', () => {
  const { rerender } = render(<Results run={run()} tracker={{}} fitCheck={noFit} onStop={vi.fn()} onStatus={vi.fn()} />)
  expect(screen.getByText(uk.results.coverage)).toBeTruthy()
  for (const state of [run({ status: 'running' }), run({ status: 'error', message: 'x' })]) {
    rerender(<Results run={state} tracker={{}} fitCheck={noFit} onStop={vi.fn()} onStatus={vi.fn()} />)
    expect(screen.queryByText(uk.results.coverage)).toBeNull()
  }
})

test('a job without a score shows a dash, not 0%', () => {
  setup(run({ jobs: [job('https://jobs.dou.ua/1', { matchScore: 0 })] }))
  expect(screen.getByText('—')).toBeTruthy()
  expect(screen.getByText(uk.results.noMatch)).toBeTruthy()
  expect(screen.queryByText(uk.results.match(0))).toBeNull()
})

test('shows tokens and estimated cost', () => {
  setup(run({ usage: { ...emptyUsage(), input: 1_000_000, output: 100_000 } }))
  // 1.1M tokens; $2 + $1 on Sonnet 5.5
  const line = screen.getByText(new RegExp(uk.results.tokens)).textContent!.replace(/\s/g, ' ')
  expect(line).toBe(`${(1_100_000).toLocaleString('uk').replace(/\s/g, ' ')} ${uk.results.tokens} · ≈ $3.00`)
})

test('paid searches with no tokens reported still show the cost', () => {
  // A turn stopped mid-stream on OpenAI: its searches are known, its tokens are not.
  setup(run({ model: 'gpt-6.2-sol', stopped: true, usage: { ...emptyUsage(), webSearches: 1 } }))
  expect(screen.getByText(new RegExp(uk.results.tokens)).textContent).toBe(`0 ${uk.results.tokens} · ≈ $0.01`)
})

test('a cost under a cent says "< $0.01", not "≈ < $0.01"', () => {
  setup(run({ usage: { ...emptyUsage(), input: 1_000 } }))
  expect(screen.getByText(new RegExp(uk.results.tokens)).textContent).toBe(
    `${(1_000).toLocaleString('uk')} ${uk.results.tokens} · < $0.01`,
  )
})

test('the cost is priced with the model the run used', () => {
  setup(run({ model: 'claude-opus-5-5', usage: { ...emptyUsage(), input: 1_000_000, output: 100_000 } }))
  // $4 + $2 on Opus 5.5
  expect(screen.getByText(new RegExp(uk.results.tokens)).textContent).toContain('≈ $6.00')
})

test('a new log line scrolls the log to the bottom again', () => {
  const props = { tracker: {}, fitCheck: noFit, onStop: vi.fn(), onStatus: vi.fn() }
  const { rerender } = render(<Results run={run({ status: 'running', log: [{ text: 'a' }] })} {...props} />)
  const scrollTo = vi.mocked(Element.prototype.scrollTo)
  const calls = scrollTo.mock.calls.length
  rerender(<Results run={run({ status: 'running', log: [{ text: 'a' }, { text: 'b' }] })} {...props} />)
  expect(scrollTo.mock.calls.length).toBe(calls + 1)
})

test('job cards: sorted by match, tags, reason, link, seen badge', () => {
  setup(
    run({
      jobs: [
        job('https://jobs.dou.ua/1', { title: 'Low', matchScore: 20 }),
        job('https://www.djinni.co/2', {
          title: 'High',
          matchScore: 95,
          salary: '$5000',
          seniority: 'senior',
          remote: true,
          location: 'Київ',
          matchReason: 'Стек збігається.',
        }),
      ],
      seen: ['https://jobs.dou.ua/1'],
    }),
  )
  const cards = screen.getAllByRole('article')
  expect(cards.map(c => within(c).getByRole('heading').textContent)).toEqual(['High', 'Low'])
  const high = within(cards[0])
  expect(high.getByText(uk.results.match(95))).toBeTruthy()
  for (const tag of ['djinni.co', '$5000', 'Senior', uk.results.remote, 'Київ', 'Стек збігається.'])
    expect(high.getByText(tag)).toBeTruthy()
  const link = high.getByRole('link', { name: `${uk.results.open}: High` }) as HTMLAnchorElement
  expect(link.href).toBe('https://www.djinni.co/2')
  expect(link.target).toBe('_blank')
  expect(link.rel).toBe('noopener noreferrer')
  expect(high.queryByText(uk.results.seen)).toBeNull()
  expect(within(cards[1]).getByText(uk.results.seen)).toBeTruthy()
  // Not in the tracker: no status select; no reason paragraph or optional tags for the bare job.
  expect(within(cards[1]).queryByRole('combobox')).toBeNull()
  expect(within(cards[1]).queryByText(uk.results.remote)).toBeNull()
})

test('a location that already says remote does not repeat the remote tag', () => {
  for (const location of ['Remote', 'Віддалено, будь-де', 'Europe (remote)']) {
    setup(run({ jobs: [job('https://jobs.dou.ua/1', { remote: true, location, seniority: 'senior' })] }))
    const card = within(screen.getByRole('article'))
    expect(card.queryByText(uk.results.remote)).toBeNull()
    expect(card.getByText(location)).toBeTruthy()
    expect(card.getByText('Senior')).toBeTruthy()
    cleanup()
  }
  // No location at all: the tag is the only word on remote work.
  setup(run({ jobs: [job('https://jobs.dou.ua/1', { remote: true, location: null })] }))
  expect(within(screen.getByRole('article')).getByText(uk.results.remote)).toBeTruthy()
})

test('status select for tracked jobs calls onStatus', async () => {
  const j = job('https://jobs.dou.ua/1', { title: 'Tracked' })
  const { onStatus } = setup(run({ jobs: [j] }), addFound({}, [j]))
  const select = screen.getByRole('combobox', { name: uk.results.status('Tracked') }) as HTMLSelectElement
  expect(select.value).toBe('new')
  expect([...select.options].map(o => o.text)).toEqual(Object.values(uk.statuses))
  await userEvent.selectOptions(select, 'applied')
  expect(onStatus).toHaveBeenCalledWith('https://jobs.dou.ua/1', 'applied')
})

test('unverified jobs go after verified ones, with a visible warning', () => {
  setup(
    run({
      jobs: [
        job('https://jobs.dou.ua/1', { title: 'Stale but shiny', matchScore: 99, verified: false }),
        job('https://jobs.dou.ua/2', { title: 'Fresh', matchScore: 60 }),
      ],
    }),
  )
  const cards = screen.getAllByRole('article')
  expect(cards.map(c => within(c).getByRole('heading').textContent)).toEqual(['Fresh', 'Stale but shiny'])
  expect(within(cards[1]).getByText(uk.results.unverified)).toBeTruthy()
  // Short label on screen; the full explanation for screen readers and on hover.
  const warn = within(cards[1]).getByText(uk.results.unverified).closest('[data-kind=warn]')!
  expect(warn.getAttribute('title')).toBe(uk.results.unverifiedHint)
  expect(warn.textContent).toContain(uk.results.unverifiedHint)
  expect(within(cards[0]).queryByText(uk.results.unverified)).toBeNull()
})

test('progress line: phase, step and a ticking timer, outside the log', () => {
  vi.useFakeTimers({ now: 0 })
  try {
    setup(run({ status: 'running', startedAt: 0 }))
    const status = progress()!
    expect(status.textContent).toBe(`${uk.results.working} · 0:00`)
    expect(announcedPhase()).toBe(uk.results.working)
    expect(screen.getByRole('log').contains(status)).toBe(false)
    act(() => vi.advanceTimersByTime(83_000))
    expect(status.textContent).toBe(`${uk.results.working} · 1:23`)
    cleanup()
    setup(run({ status: 'running', startedAt: 0, progress: { phase: 'fetching', step: 2 } }))
    expect(progress()!.textContent).toContain(`${uk.results.phases.fetching} · ${uk.results.step(2)}`)
    expect(announcedPhase()).toBe(uk.results.phases.fetching)
  } finally {
    vi.useRealTimers()
  }
})

test('no progress line once the run is done', () => {
  setup(run({ status: 'done' }))
  expect(progress()).toBeNull()
})

test('publication date: relative, coloured by freshness', () => {
  vi.useFakeTimers({ now: new Date('2026-12-01T10:00:00'), toFake: ['Date'] })
  try {
    setup(
      run({
        jobs: [
          job('https://jobs.dou.ua/1', { title: 'Fresh one', postedAt: '2026-11-28' }),
          job('https://jobs.dou.ua/2', { title: 'Old one', postedAt: '2026-09-15', matchScore: 10 }),
          job('https://jobs.dou.ua/3', { title: 'No date', matchScore: 5 }),
        ],
      }),
    )
    const [fresh, old, none] = screen.getAllByRole('article')
    // On screen just "3 дні тому" with a clock icon; "опубліковано …" for screen readers.
    const freshTag = within(fresh).getByText(uk.results.posted('3 дні тому')).closest('[data-kind=date]')!
    expect(freshTag.getAttribute('data-fresh')).toBe('fresh')
    expect(within(fresh).getByText('3 дні тому').getAttribute('aria-hidden')).toBe('true')
    expect(
      within(old)
        .getByText(/^опубліковано /)
        .closest('[data-kind=date]')!
        .getAttribute('data-fresh'),
    ).toBe('old')
    expect(within(none).queryByText(/^опубліковано /)).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

test('a DOU vacancy of a Top-50 company gets its rank badge', () => {
  setup(
    run({
      jobs: [
        job('https://jobs.dou.ua/companies/softserve/vacancies/1/', { title: 'At SoftServe' }),
        job('https://jobs.dou.ua/companies/small-co/vacancies/2/', { title: 'Elsewhere', matchScore: 10 }),
      ],
    }),
  )
  const [top, other] = screen.getAllByRole('article')
  expect(within(top).getByText(uk.results.top50(2))).toBeTruthy()
  expect(within(other).queryByText(/ТОП-50/)).toBeNull()
})

test('completion is announced to screen readers; errors as alerts', () => {
  const { rerender } = render(
    <Results run={run({ status: 'running' })} tracker={{}} fitCheck={noFit} onStop={vi.fn()} onStatus={vi.fn()} />,
  )
  const live = screen.getAllByRole('status').find(el => el.className === 'sr-only')!
  expect(live.textContent).toBe('')
  rerender(
    <Results
      run={run({ status: 'done', jobs: [job('https://jobs.dou.ua/1')] })}
      tracker={{}}
      fitCheck={noFit}
      onStop={vi.fn()}
      onStatus={vi.fn()}
    />,
  )
  expect(live.textContent).toBe(uk.results.announceDone(1))
  // A search the user stopped is not announced as finished.
  rerender(
    <Results
      run={run({ status: 'done', stopped: true, jobs: [job('https://jobs.dou.ua/1')] })}
      tracker={{}}
      fitCheck={noFit}
      onStop={vi.fn()}
      onStatus={vi.fn()}
    />,
  )
  expect(live.textContent).toBe(uk.results.announceStopped(1))
  rerender(
    <Results run={run({ status: 'error', message: 'Boom' })} tracker={{}} fitCheck={noFit} onStop={vi.fn()} onStatus={vi.fn()} />,
  )
  expect(screen.getByRole('alert').textContent).toBe('Boom')
})

test('a job whose page does not name the employer says so', () => {
  setup(run({ jobs: [job('https://jobs.dou.ua/1', { company: '' })] }))
  expect(screen.getByText(uk.results.noCompany)).toBeTruthy()
})

test('skipped tracked jobs: "no new jobs" with their count instead of "nothing found", and a note above found ones', () => {
  setup(run({ skipped: 15 }))
  expect(screen.getByText(uk.results.noNew(15))).toBeTruthy()
  expect(screen.queryByText(uk.results.empty)).toBeNull()

  cleanup()
  // The agent was asked to skip, but the app saw none on its pages (always so with OpenAI).
  setup(run({ skipped: 0 }))
  expect(screen.getByText(uk.results.noNew(0))).toBeTruthy()

  cleanup()
  setup(run({ skipped: 3, jobs: [job('https://djinni.co/jobs/1')] }))
  expect(screen.getByText(uk.results.skipped(3))).toBeTruthy()

  cleanup()
  setup(run({ status: 'running', skipped: 0 }))
  expect(screen.queryByText(uk.results.noNew(0))).toBeNull()
})

test('a search a limit ended early with no jobs gets no "nothing found" advice', () => {
  const summary = uk.agent.stoppedEarly(uk.agent.limits.pages, 0)
  setup(run({ early: true, summary, skipped: 0 }))
  expect(screen.getByText(summary)).toBeTruthy()
  expect(screen.queryByText(uk.results.empty)).toBeNull()
  expect(screen.queryByText(uk.results.noNew(0))).toBeNull()
})

test('a stopped search with no jobs gets no "nothing found" advice', () => {
  setup(run({ stopped: true, summary: uk.agent.stopped }))
  // Not "found 0": the search did not finish looking. The agent's "stopped" line would only repeat the heading.
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(uk.results.stopped)
  expect(screen.queryByText(uk.agent.stopped)).toBeNull()
  expect(screen.queryByText(uk.results.empty)).toBeNull()

  cleanup()
  setup(run({ stopped: true, skipped: 0 }))
  expect(screen.queryByText(uk.results.noNew(0))).toBeNull()
})
