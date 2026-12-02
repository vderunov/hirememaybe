import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { Job } from '../agent/search.ts'
import type { Profile } from '../criteria.ts'
import { type Fit, profileStamp } from '../fit.ts'
import { keepRange } from '../lib/text.ts'
import { uk } from '../locales/uk.ts'
import { type FitCheck, FitPanel } from './FitPanel.tsx'

const job: Job = {
  url: 'https://jobs.dou.ua/1',
  host: 'jobs.dou.ua',
  title: 'Senior React',
  company: 'Acme',
  location: null,
  remote: null,
  seniority: null,
  salary: null,
  matchScore: 80,
  matchReason: '',
  verified: true,
  postedAt: null,
}

const profile: Profile = {
  title: 'Frontend Developer',
  seniority: 'senior',
  years: 5,
  skills: ['React'],
  languages: [],
  location: null,
  salary: null,
  summary: '',
  highlights: [],
  sources: ['resume'],
}

const saved = (patch: Partial<Fit> = {}): Fit => ({
  checkedAt: '2026-12-01T10:00:00.000Z',
  stamp: profileStamp(profile),
  lang: 'uk',
  cost: 0.03,
  summary: 'Твій React — саме те, що треба.',
  items: [
    { requirement: 'React', nice: false, status: 'have', note: '5 років', mine: false },
    { requirement: 'TypeScript', nice: false, status: 'have', note: '', mine: false },
    { requirement: 'Next.js', nice: true, status: 'related', note: 'React близький', mine: false },
    { requirement: 'GraphQL', nice: false, status: 'new', note: '', mine: false },
  ],
  ...patch,
})

const checker = (patch: Partial<FitCheck> = {}): FitCheck => ({
  profile,
  ready: true,
  cost: '$0.02–0.08',
  run: vi.fn(async () => ({ ok: true as const })),
  goTo: vi.fn(),
  confirm: vi.fn(),
  ...patch,
})

const toggle = () => screen.getByRole('button', { name: new RegExp(uk.fit.toggle) })
const open = () => userEvent.click(toggle())
const runButton = (name: string) => screen.getByRole('button', { name: new RegExp(name) })
const live = () => screen.getAllByRole('status')[0]

test('closed by default; the toggle opens and closes the panel', async () => {
  render(<FitPanel job={job} fit={undefined} check={checker()} />)
  expect(toggle().getAttribute('aria-expanded')).toBe('false')
  await open()
  expect(toggle().getAttribute('aria-expanded')).toBe('true')
  const panel = screen.getByRole('region', { name: `${uk.fit.toggle}: ${job.title}` })
  expect(toggle().getAttribute('aria-controls')).toBe(panel.id)
  expect(within(panel).getByText(uk.fit.intro)).toBeTruthy()
  expect(runButton(uk.fit.run).textContent).toContain(uk.fit.cost(keepRange('$0.02–0.08')))
  await open()
  expect(screen.queryByRole('region')).toBeNull()
})

test('the tracker gets a quiet text toggle', () => {
  const { rerender } = render(<FitPanel job={job} fit={undefined} check={checker()} />)
  const big = toggle().className
  rerender(<FitPanel job={job} fit={undefined} check={checker()} compact />)
  expect(toggle().className).not.toBe(big)
})

test('without a profile or a key, a link leads to the card that fixes it', async () => {
  const goTo = vi.fn()
  const { rerender } = render(<FitPanel job={job} fit={undefined} check={checker({ profile: null, goTo })} />)
  await open()
  await userEvent.click(screen.getByRole('button', { name: new RegExp(uk.fit.needProfile) }))
  expect(goTo).toHaveBeenLastCalledWith('criteria')
  rerender(<FitPanel job={job} fit={undefined} check={checker({ ready: false, goTo })} />)
  await userEvent.click(screen.getByRole('button', { name: new RegExp(uk.fit.needKey) }))
  expect(goTo).toHaveBeenLastCalledWith('key')
  expect(screen.queryByRole('button', { name: new RegExp(uk.fit.run) })).toBeNull()
})

test('a run shows how long it takes, keeps the focus on Cancel, then on the result', async () => {
  let finish = (_: { ok: true }) => {}
  const run = vi.fn(() => new Promise<{ ok: true }>(resolve => (finish = resolve)))
  const check = checker({ run })
  const { rerender } = render(<FitPanel job={job} fit={undefined} check={check} />)
  await open()
  await userEvent.click(runButton(uk.fit.run))
  expect(run).toHaveBeenCalledWith(job, profile, expect.any(AbortSignal))
  expect(live().textContent).toBe(uk.fit.checking)
  expect(screen.getByText(uk.fit.usually)).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: uk.fit.cancel }))
  expect(screen.getByText('0:00')).toBeTruthy()
  await act(() => new Promise(resolve => setTimeout(resolve, 1100)))
  expect(screen.getByText('0:01')).toBeTruthy()
  // The app saves the comparison into the tracker, which brings it back here as a prop.
  rerender(<FitPanel job={job} fit={saved()} check={check} />)
  await act(async () => finish({ ok: true }))
  expect(await screen.findByText(uk.fit.groups.have)).toBeTruthy()
  expect(live().textContent).toBe(uk.fit.done)
  expect(document.activeElement).toBe(screen.getByRole('region'))
})

test('shows strengths first, related next, new last, with no count of what is new', async () => {
  render(<FitPanel job={job} fit={saved()} check={checker()} />)
  await open()
  const panel = screen.getByRole('region')
  expect(within(panel).getByText(uk.fit.headlineBefore, { exact: false }).textContent).toBe(
    `${uk.fit.headlineBefore}2${uk.fit.headlineAfter(2)}`,
  )
  expect(within(panel).getByText('Твій React — саме те, що треба.')).toBeTruthy()
  const lists = within(panel).getAllByRole('list')
  expect(lists.map(l => document.getElementById(l.getAttribute('aria-labelledby')!)!.textContent?.trim())).toEqual([
    uk.fit.groups.have,
    uk.fit.groups.related,
    uk.fit.groups.new,
  ])
  expect(within(lists[0]).getAllByRole('listitem')).toHaveLength(2)
  expect(within(lists[0]).getByText('5 років')).toBeTruthy()
  expect(within(lists[1]).getByText(uk.fit.nice)).toBeTruthy()
  expect(within(lists[2]).getByText('GraphQL')).toBeTruthy()
  expect(within(panel).getByText(uk.fit.reassure)).toBeTruthy()
  expect(within(panel).getByText(/≈ \$0\.03/)).toBeTruthy()
  const link = within(panel).getByRole('link', { name: new RegExp(uk.fit.open.replace(' ↗', '')) })
  expect(link.getAttribute('href')).toBe(job.url)
  expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  // Up to date and in this language: no update offered.
  expect(within(panel).queryByRole('button', { name: new RegExp(uk.fit.refresh) })).toBeNull()
})

test('without strengths there is no headline; an empty summary and a zero cost are not shown', async () => {
  const items = saved().items.filter(i => i.status !== 'have')
  // Without a key there is no "compare again" with its price estimate, so any "≈" would be the saved cost.
  render(<FitPanel job={job} fit={saved({ items, summary: '', cost: 0 })} check={checker({ ready: false })} />)
  await open()
  expect(screen.queryByText(uk.fit.headlineBefore, { exact: false })).toBeNull()
  expect(screen.queryByText(uk.fit.groups.have)).toBeNull()
  expect(screen.queryByText(/≈/)).toBeNull()
})

test('a comparison from an older profile or in another language offers an update, above the result', async () => {
  const run = vi.fn(async () => ({ ok: true as const }))
  const { rerender } = render(<FitPanel job={job} fit={saved({ stamp: 'old' })} check={checker({ run })} />)
  await open()
  const notice = screen.getByText(uk.fit.stale)
  expect(notice.compareDocumentPosition(screen.getByText(uk.fit.groups.have)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await userEvent.click(runButton(uk.fit.refresh))
  expect(run).toHaveBeenCalledOnce()

  rerender(<FitPanel job={job} fit={saved({ lang: 'en' })} check={checker({ run })} />)
  expect(screen.getByText(uk.fit.otherLang)).toBeTruthy()
  // Unknown language (saved before this was recorded): nothing to say.
  rerender(<FitPanel job={job} fit={saved({ lang: null })} check={checker({ run })} />)
  expect(screen.queryByText(uk.fit.otherLang)).toBeNull()
  // With the profile removed there is nothing to compare an old stamp with.
  rerender(<FitPanel job={job} fit={saved({ stamp: 'old' })} check={checker({ profile: null })} />)
  expect(screen.queryByText(uk.fit.stale)).toBeNull()
})

test('a failed comparison shows its message as an alert', async () => {
  render(
    <FitPanel job={job} fit={undefined} check={checker({ run: vi.fn(async () => ({ ok: false as const, message: 'Boom' })) })} />,
  )
  await open()
  await userEvent.click(runButton(uk.fit.run))
  expect((await screen.findByRole('alert')).textContent).toBe('Boom')
  expect(live().textContent).toBe('')
})

test('a comparison that throws ends the run and shows an error', async () => {
  const run = vi.fn(async () => {
    throw new Error('Boom')
  })
  render(<FitPanel job={job} fit={undefined} check={checker({ run })} />)
  await open()
  await userEvent.click(runButton(uk.fit.run))
  expect((await screen.findByRole('alert')).textContent).toBe(uk.moduleFailed)
  expect(screen.queryByRole('button', { name: uk.fit.cancel })).toBeNull()
  expect(runButton(uk.fit.run)).toBeTruthy()
})

test('cancel is quiet and keeps the focus; unmount aborts a running comparison', async () => {
  const signals: AbortSignal[] = []
  const run = vi.fn(
    (_job: Job, _profile: Profile, signal: AbortSignal) =>
      new Promise<{ ok: false; message: string }>(resolve => {
        signals.push(signal)
        signal.addEventListener('abort', () => resolve({ ok: false, message: uk.fit.stopped }))
      }),
  )
  const { unmount } = render(<FitPanel job={job} fit={undefined} check={checker({ run })} />)
  await open()
  await userEvent.click(runButton(uk.fit.run))
  await userEvent.click(screen.getByRole('button', { name: uk.fit.cancel }))
  expect(signals[0].aborted).toBe(true)
  await vi.waitFor(() => expect(live().textContent).toBe(uk.fit.stopped))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('region'))
  await userEvent.click(runButton(uk.fit.run))
  unmount()
  expect(signals[1].aborted).toBe(true)
})

test('"I have this" on a new item hands it to the app and keeps the focus in the panel', async () => {
  const confirm = vi.fn()
  const check = checker({ confirm })
  render(<FitPanel job={job} fit={saved()} check={check} />)
  await open()
  // Only what is new gets the button.
  expect(screen.getAllByRole('button', { name: new RegExp(uk.fit.mine) })).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: `${uk.fit.mine}: GraphQL` }))
  expect(confirm).toHaveBeenCalledWith(job, saved(), profile, 'GraphQL', true)
  expect(live().textContent).toBe(uk.fit.added('GraphQL'))
  expect(document.activeElement).toBe(screen.getByRole('region'))
})

test('an item the user added is marked as theirs and can be taken back', async () => {
  const confirm = vi.fn()
  const items = saved().items.map(i => (i.requirement === 'GraphQL' ? { ...i, status: 'have' as const, mine: true } : i))
  render(<FitPanel job={job} fit={saved({ items })} check={checker({ confirm })} />)
  await open()
  const have = screen.getAllByRole('list')[0]
  expect(within(have).getByText(uk.fit.mineNote)).toBeTruthy()
  expect(screen.queryByText(uk.fit.groups.new)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: `${uk.fit.undo}: GraphQL` }))
  expect(confirm).toHaveBeenLastCalledWith(job, saved({ items }), profile, 'GraphQL', false)
  expect(live().textContent).toBe(uk.fit.removed('GraphQL'))
})

test('a full list of facts or no profile: no "I have this"', async () => {
  const full = { ...profile, highlights: Array.from({ length: 20 }, (_, i) => `f${i}`) }
  const { rerender } = render(<FitPanel job={job} fit={saved()} check={checker({ profile: full })} />)
  await open()
  expect(screen.queryByRole('button', { name: new RegExp(uk.fit.mine) })).toBeNull()
  expect(screen.getByText(uk.fit.factsFull(20))).toBeTruthy()
  rerender(<FitPanel job={job} fit={saved()} check={checker({ profile: null })} />)
  expect(screen.queryByRole('button', { name: new RegExp(uk.fit.mine) })).toBeNull()
  expect(screen.queryByText(uk.fit.factsFull(20))).toBeNull()
})

test('a profile without facts gets a tip to upload the resume again', async () => {
  const { rerender } = render(<FitPanel job={job} fit={undefined} check={checker()} />)
  await open()
  expect(screen.getByText(uk.fit.tip)).toBeTruthy()
  rerender(<FitPanel job={job} fit={undefined} check={checker({ profile: { ...profile, highlights: ['Fintech'] } })} />)
  expect(screen.queryByText(uk.fit.tip)).toBeNull()
  rerender(<FitPanel job={job} fit={undefined} check={checker({ profile: null })} />)
  expect(screen.queryByText(uk.fit.tip)).toBeNull()
})

test('a current comparison can be made again; an outdated one offers only its update', async () => {
  const run = vi.fn(async () => ({ ok: true as const }))
  const { rerender } = render(<FitPanel job={job} fit={saved()} check={checker({ run })} />)
  await open()
  const again = screen.getByRole('button', { name: `${uk.fit.again}: ${job.title}` })
  expect(again.parentElement?.textContent).toContain(uk.fit.cost(keepRange('$0.02–0.08')))
  await userEvent.click(again)
  expect(run).toHaveBeenCalledWith(job, profile, expect.any(AbortSignal))

  rerender(<FitPanel job={job} fit={saved({ stamp: 'old' })} check={checker({ run })} />)
  expect(screen.queryByRole('button', { name: new RegExp(uk.fit.again) })).toBeNull()
  rerender(<FitPanel job={job} fit={saved()} check={checker({ ready: false })} />)
  expect(screen.queryByRole('button', { name: new RegExp(uk.fit.again) })).toBeNull()
  rerender(<FitPanel job={job} fit={saved()} check={checker({ profile: null })} />)
  expect(screen.queryByRole('button', { name: new RegExp(uk.fit.again) })).toBeNull()
})

test('in a narrow card a long group starts folded and unfolds on request', async () => {
  const items = Array.from({ length: 6 }, (_, i) => ({
    requirement: `Skill ${i}`,
    nice: false,
    status: 'have' as const,
    note: '',
    mine: false,
  }))
  const { rerender } = render(<FitPanel job={job} fit={saved({ items })} check={checker()} narrow />)
  await open()
  const list = () => screen.getAllByRole('list')[0]
  expect(within(list()).getAllByRole('listitem')).toHaveLength(4)
  // The headline still counts all of them.
  expect(screen.getByText(uk.fit.headlineBefore, { exact: false }).textContent).toContain('6')
  const more = screen.getByRole('button', { name: uk.fit.more(2) })
  expect(more.getAttribute('aria-expanded')).toBe('false')
  await userEvent.click(more)
  expect(within(list()).getAllByRole('listitem')).toHaveLength(6)
  const less = screen.getByRole('button', { name: uk.fit.less })
  expect(less.getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(less)
  await userEvent.click(less)
  expect(within(list()).getAllByRole('listitem')).toHaveLength(4)

  // Elsewhere there is room: nothing folds.
  rerender(<FitPanel job={job} fit={saved({ items })} check={checker()} />)
  expect(within(list()).getAllByRole('listitem')).toHaveLength(6)
  expect(screen.queryByRole('button', { name: uk.fit.more(2) })).toBeNull()
})

test('a price range never breaks at its dash', async () => {
  render(<FitPanel job={job} fit={undefined} check={checker()} />)
  await open()
  expect(runButton(uk.fit.run).textContent).toContain('$0.02⁠–⁠0.08')
})

test('on Haiku the prices read "< $0.01", not "≈ < $0.01"', async () => {
  render(<FitPanel job={job} fit={saved({ cost: 0.002 })} check={checker({ cost: '< $0.01' })} />)
  await open()
  const foot = screen.getByRole('button', { name: new RegExp(uk.fit.again) }).parentElement as HTMLElement
  expect(foot.textContent).toContain(`· < $0.01 ·`)
  expect(foot.textContent).toContain(`(${uk.fit.cost('< $0.01')})`)
  expect(foot.textContent).not.toContain('≈ <')
})
