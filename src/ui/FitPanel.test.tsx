import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { Job } from '../agent/search.ts'
import type { Profile } from '../criteria.ts'
import { type Fit, profileStamp } from '../fit.ts'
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
  summary: '',
  sources: ['resume'],
}

const saved = (patch: Partial<Fit> = {}): Fit => ({
  checkedAt: '2026-12-01T10:00:00.000Z',
  stamp: profileStamp(profile),
  cost: 0.03,
  summary: 'Твій React — саме те, що треба.',
  items: [
    { requirement: 'React', nice: false, status: 'have', note: '5 років' },
    { requirement: 'TypeScript', nice: false, status: 'have', note: '' },
    { requirement: 'Next.js', nice: true, status: 'related', note: 'React близький' },
    { requirement: 'GraphQL', nice: false, status: 'new', note: '' },
  ],
  ...patch,
})

const checker = (patch: Partial<FitCheck> = {}): FitCheck => ({
  profile,
  ready: true,
  cost: '$0.02–0.08',
  run: vi.fn(async () => ({ ok: true as const })),
  ...patch,
})

const toggle = () => screen.getByRole('button', { name: new RegExp(uk.fit.toggle) })
const open = () => userEvent.click(toggle())

test('closed by default; the toggle opens and closes the panel', async () => {
  render(<FitPanel job={job} fit={undefined} check={checker()} />)
  expect(toggle().getAttribute('aria-expanded')).toBe('false')
  await open()
  expect(toggle().getAttribute('aria-expanded')).toBe('true')
  const panel = screen.getByRole('region', { name: `${uk.fit.toggle}: ${job.title}` })
  expect(toggle().getAttribute('aria-controls')).toBe(panel.id)
  expect(within(panel).getByText(uk.fit.intro)).toBeTruthy()
  expect(within(panel).getByRole('button', { name: new RegExp(uk.fit.run) }).textContent).toContain(uk.fit.cost('$0.02–0.08'))
  await open()
  expect(screen.queryByRole('region')).toBeNull()
})

test('says what is missing instead of a run button', async () => {
  const { rerender } = render(<FitPanel job={job} fit={undefined} check={checker({ profile: null })} />)
  await open()
  expect(screen.getByText(uk.fit.needProfile)).toBeTruthy()
  rerender(<FitPanel job={job} fit={undefined} check={checker({ ready: false })} />)
  expect(screen.getByText(uk.fit.needKey)).toBeTruthy()
  expect(screen.queryByRole('button', { name: new RegExp(uk.fit.run) })).toBeNull()
})

test('runs the comparison, announces progress and the result', async () => {
  let finish = (_: { ok: true }) => {}
  const run = vi.fn(() => new Promise<{ ok: true }>(resolve => (finish = resolve)))
  const check = checker({ run })
  const { rerender } = render(<FitPanel job={job} fit={undefined} check={check} />)
  await open()
  await userEvent.click(screen.getByRole('button', { name: new RegExp(uk.fit.run) }))
  expect(run).toHaveBeenCalledWith(job, profile, expect.any(AbortSignal))
  const live = screen.getAllByRole('status')[0]
  expect(live.textContent).toBe(uk.fit.checking)
  expect(screen.getByRole('button', { name: uk.fit.cancel })).toBeTruthy()
  finish({ ok: true })
  // The app saves the comparison into the tracker, which brings it back here as a prop.
  rerender(<FitPanel job={job} fit={saved()} check={check} />)
  expect(await screen.findByText(uk.fit.groups.have)).toBeTruthy()
  expect(live.textContent).toBe(uk.fit.done)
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
  expect(lists.map(l => l.getAttribute('aria-labelledby')).map(id => document.getElementById(id!)!.textContent?.trim())).toEqual([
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
  // Up to date: no refresh offered.
  expect(within(panel).queryByText(uk.fit.stale)).toBeNull()
})

test('without strengths there is no headline; an empty summary and a zero cost are not shown', async () => {
  const items = saved().items.filter(i => i.status !== 'have')
  render(<FitPanel job={job} fit={saved({ items, summary: '', cost: 0 })} check={checker()} />)
  await open()
  expect(screen.queryByText(uk.fit.headlineBefore, { exact: false })).toBeNull()
  expect(screen.queryByText(uk.fit.groups.have)).toBeNull()
  expect(screen.queryByText(/≈/)).toBeNull()
})

test('a comparison made from an older profile offers an update', async () => {
  const run = vi.fn(async () => ({ ok: true as const }))
  const { rerender } = render(<FitPanel job={job} fit={saved({ stamp: 'old' })} check={checker({ run })} />)
  await open()
  expect(screen.getByText(uk.fit.stale)).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: new RegExp(uk.fit.refresh) }))
  expect(run).toHaveBeenCalledOnce()
  // With the profile removed there is nothing to update from.
  rerender(<FitPanel job={job} fit={saved({ stamp: 'old' })} check={checker({ profile: null })} />)
  expect(screen.queryByText(uk.fit.stale)).toBeNull()
})

test('a failed comparison shows its message as an alert', async () => {
  render(
    <FitPanel job={job} fit={undefined} check={checker({ run: vi.fn(async () => ({ ok: false as const, message: 'Boom' })) })} />,
  )
  await open()
  await userEvent.click(screen.getByRole('button', { name: new RegExp(uk.fit.run) }))
  expect((await screen.findByRole('alert')).textContent).toBe('Boom')
  expect(screen.getAllByRole('status')[0].textContent).toBe('')
})

test('cancel and unmount abort a running comparison', async () => {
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
  await userEvent.click(screen.getByRole('button', { name: new RegExp(uk.fit.run) }))
  await userEvent.click(screen.getByRole('button', { name: uk.fit.cancel }))
  expect(signals[0].aborted).toBe(true)
  expect(await screen.findByText(uk.fit.stopped)).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: new RegExp(uk.fit.run) }))
  unmount()
  expect(signals[1].aborted).toBe(true)
})
