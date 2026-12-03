import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { Criteria } from '../criteria.ts'
import { uk } from '../locales/uk.ts'
import type { Sources } from '../sources.ts'
import { RunPanel } from './RunPanel.tsx'

const criteria = (patch: Partial<Criteria> = {}): Criteria => ({
  modes: ['keywords'],
  keywords: ['React'],
  prompt: '',
  profile: null,
  ...patch,
})
const sources = (patch: Partial<Sources> = {}): Sources => ({
  boards: { djinni: true, dou: true, solana: false, web3career: false },
  custom: [],
  resolved: {},
  lastSearched: {},
  top50: { on: false, types: [] },
  ...patch,
})

function setup(props: Partial<Parameters<typeof RunPanel>[0]> = {}) {
  const onRun = vi.fn()
  const onStop = vi.fn()
  render(
    <RunPanel
      apiKey="sk-ant-x"
      model="claude-sonnet-5-5"
      criteria={criteria()}
      sources={sources()}
      running={false}
      onRun={onRun}
      onStop={onStop}
      {...props}
    />,
  )
  return { onRun, onStop }
}

test('ready: shows summary and starts the search', async () => {
  const { onRun } = setup()
  expect(screen.getByText('Djinni, DOU')).toBeTruthy()
  expect(screen.getByText(uk.run.modeShort.keywords)).toBeTruthy()
  expect(screen.getByText(uk.run.cost('$0.10–0.60'))).toBeTruthy()
  expect(screen.queryByRole('heading')).toBeNull()
  expect(screen.getAllByRole('term').map(term => term.textContent)).toEqual([uk.run.sources, uk.run.criteria])
  await userEvent.click(screen.getByRole('button', { name: uk.run.start }))
  expect(onRun).toHaveBeenCalledOnce()
})

test.each([
  ['no key', { apiKey: '' }, uk.run.needKey],
  [
    'no sources',
    { sources: sources({ boards: { djinni: false, dou: false, solana: false, web3career: false } }) },
    uk.run.needSource,
  ],
  ['no criteria', { criteria: criteria({ keywords: [] }) }, uk.run.needCriteria],
])('blocked when %s', (_, props, text) => {
  const { onRun } = setup(props)
  const button = screen.getByRole('button', { name: text }) as HTMLButtonElement
  expect(button.disabled).toBe(false)
  expect(button.getAttribute('aria-disabled')).toBe('true')
  button.click()
  expect(onRun).not.toHaveBeenCalled()
})

test('lists no sources as a dash', () => {
  setup({ sources: sources({ boards: { djinni: false, dou: false, solana: false, web3career: false } }) })
  expect(screen.getByText('—')).toBeTruthy()
})

test('includes custom URLs and confirmed companies, and joins all modes', () => {
  setup({
    criteria: criteria({
      modes: ['keywords', 'resume', 'linkedin', 'prompt'],
      prompt: 'Middle React',
      profile: {
        title: 'Dev',
        seniority: null,
        years: null,
        skills: [],
        languages: [],
        location: null,
        salary: null,
        summary: '',
        highlights: [],
        sources: ['resume', 'linkedin'],
      },
    }),
    sources: sources({
      boards: { djinni: false, dou: true, solana: false, web3career: false },
      custom: ['macpaw.com/careers', 'SoftServe'],
      resolved: {
        SoftServe: {
          status: 'found',
          company: 'SoftServe Inc',
          url: 'https://career.softserveinc.com',
          host: 'career.softserveinc.com',
          confirmed: true,
        },
      },
    }),
  })
  expect(screen.getByText('DOU, macpaw.com, SoftServe Inc')).toBeTruthy()
  const { keywords, resume, linkedin, prompt } = uk.run.modeShort
  expect(screen.getByText([keywords, resume, linkedin, prompt].join(' + '))).toBeTruthy()
})

test('criteria list only the enabled ways that have data, or a dash', () => {
  setup({ criteria: criteria({ modes: ['keywords', 'resume', 'linkedin', 'prompt'], prompt: '  ' }) })
  expect(screen.getByText(uk.run.modeShort.keywords)).toBeTruthy()
  cleanup()
  setup({ criteria: criteria({ modes: ['resume', 'linkedin'], keywords: ['React'] }) })
  expect(screen.getByText('—')).toBeTruthy()
})

test('warns about unconfirmed company names', () => {
  setup({
    sources: sources({
      custom: ['SoftServe', 'EPAM'],
      resolved: { EPAM: { status: 'found', company: 'EPAM', url: 'https://epam.com', host: 'epam.com', confirmed: false } },
    }),
  })
  expect(screen.getByText(uk.run.unconfirmed(2))).toBeTruthy()
})

test('running: stop button, no unconfirmed warning', async () => {
  const { onStop, onRun } = setup({ running: true, sources: sources({ custom: ['SoftServe'] }) })
  expect(screen.queryByText(uk.run.unconfirmed(1))).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: uk.run.stop }))
  expect(onStop).toHaveBeenCalledOnce()
  expect(onRun).not.toHaveBeenCalled()
})

test('unknown model falls back to the default model cost', () => {
  setup({ model: 'claude-unknown' })
  expect(screen.getByText(uk.run.cost('$0.10–0.60'))).toBeTruthy()
})

test('Haiku shows its own cost range', () => {
  setup({ model: 'claude-haiku-5-5' })
  expect(screen.getByText(uk.run.cost('$0.01–0.05'))).toBeTruthy()
})

test('with more than 20 custom sources the panel explains the rotation', () => {
  const custom = Array.from({ length: 47 }, (_, i) => `c${i}.com`)
  setup({ sources: sources({ custom }) })
  expect(screen.getByText(uk.run.rotation(20, 47))).toBeTruthy()
  cleanup()
  setup({ sources: sources({ custom: custom.slice(0, 20) }) })
  expect(screen.queryByText(uk.run.rotation(20, 20))).toBeNull()
})
