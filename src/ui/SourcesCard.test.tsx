import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { uk } from '../locales/uk.ts'
import type { Sources } from '../sources.ts'
import { apiError, json, message, mockApi, toolUse } from '../test/api.ts'
import { SourcesCard } from './SourcesCard.tsx'

afterEach(() => {
  vi.doUnmock('../providers/anthropic/index.ts')
})

const empty = (): Sources => ({
  boards: { djinni: true, dou: true, solana: false, web3career: false },
  custom: [],
  resolved: {},
  lastSearched: {},
  top50: { on: false, types: [] },
})

function setup(initial: Sources = empty(), apiKey = 'sk-ant-x') {
  const changes: Sources[] = []
  function Harness() {
    const [sources, setSources] = useState(initial)
    return (
      <SourcesCard
        sources={sources}
        hasKey={apiKey !== ''}
        getKey={() => apiKey}
        model="claude-sonnet-5-5"
        onChange={update =>
          setSources(current => {
            const next = update(current)
            changes.push(next)
            return next
          })
        }
      />
    )
  }
  render(<Harness />)
  return { changes, last: () => changes.at(-1)! }
}

const input = () => screen.getByLabelText(uk.sources.custom)
const report = (results: { name: string; company: string | null; url: string | null }[]) =>
  json(message([toolUse('report_careers_pages', { results })], 'tool_use'))

test('board switches toggle each board', async () => {
  const { last } = setup()
  const [djinni, dou] = screen.getAllByRole('switch') as HTMLInputElement[]
  expect(djinni.checked && dou.checked).toBe(true)
  await userEvent.click(djinni)
  expect(last().boards).toEqual({ djinni: false, dou: true, solana: false, web3career: false })
  await userEvent.click(screen.getByText('DOU', { selector: 'b' }))
  expect(last().boards).toEqual({ djinni: false, dou: false, solana: false, web3career: false })
})

test('mixed list: tags each chip and lists invalid sources with reasons', async () => {
  const { last } = setup()
  await userEvent.type(input(), 'https://career.sigma.software/, SoftServe, http://192.168.0.1{Enter}')
  expect(last().custom).toEqual(['https://career.sigma.software/', 'SoftServe', 'http://192.168.0.1'])
  expect(screen.getByText('3 / 100')).toBeTruthy()

  const chip = (label: string) => screen.getByText(label, { selector: 'span' })
  expect(within(chip('career.sigma.software')).getByText('url')).toBeTruthy()
  expect(within(chip('SoftServe')).getByText(uk.sources.tagName)).toBeTruthy()
  const bad = chip('http://192.168.0.1')
  expect(within(bad).getByText(uk.sources.tagBad)).toBeTruthy()
  expect(bad.title).toBe(uk.validate.ip)

  expect(screen.getByText(uk.sources.bad(1))).toBeTruthy()
  expect(screen.getByRole('listitem').textContent).toBe(`http://192.168.0.1 — ${uk.validate.ip}`)
})

test('several invalid sources use the plural message', async () => {
  setup({ ...empty(), custom: ['http://localhost', 'ftp://x.com'] })
  expect(screen.getByText(uk.sources.bad(2))).toBeTruthy()
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
})

test('without a key the resolve button is disabled', () => {
  setup({ ...empty(), custom: ['SoftServe'] }, '')
  const button = screen.getByRole('button', { name: uk.sources.resolveButton }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  // Disabled outright: no aria-disabled="false" contradicting it.
  expect(button.hasAttribute('aria-disabled')).toBe(false)
  expect(screen.getByText(uk.sources.needKey)).toBeTruthy()
})

test('no resolve box when there are no unresolved names', () => {
  setup({ ...empty(), custom: ['macpaw.com/careers'] })
  expect(screen.queryByRole('button', { name: uk.sources.resolveButton })).toBeNull()
})

test('resolve, then confirm, change, reject and retry', async () => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  const { requests } = mockApi(async () => {
    await gate
    return report([
      { name: 'SoftServe', company: 'SoftServe Inc', url: 'https://career.softserveinc.com/vacancies?utm_source=x' },
      { name: 'Nowhere', company: null, url: null },
    ])
  })
  const { last } = setup({ ...empty(), custom: ['SoftServe', 'Nowhere'] })
  expect(screen.getByText('SoftServe, Nowhere')).toBeTruthy()
  expect(screen.getByText('≈ $0.05')).toBeTruthy()

  await userEvent.click(screen.getByRole('button', { name: uk.sources.resolveButton }))
  const busy = screen.getByRole('button', { name: uk.sources.resolving }) as HTMLButtonElement
  expect(busy.disabled).toBe(false)
  expect(busy.getAttribute('aria-disabled')).toBe('true')
  expect(document.activeElement).toBe(busy)
  await userEvent.click(busy)
  release()

  const link = (await screen.findByRole('link', { name: /career\.softserveinc\.com\/vacancies/ })) as HTMLAnchorElement
  expect(link.href).toBe('https://career.softserveinc.com/vacancies')
  expect(link.rel).toBe('noopener noreferrer')
  expect(screen.getByText(/SoftServe Inc/)).toBeTruthy()
  expect(screen.getByText(uk.sources.notFound)).toBeTruthy()
  expect(screen.queryByRole('button', { name: uk.sources.resolveButton })).toBeNull()
  expect((requests[0].body.messages as { content: string }[])[0].content).toContain('- SoftServe\n- Nowhere')
  expect(requests).toHaveLength(1)
  const focused = () => document.activeElement?.textContent
  // The resolve button is gone; focus lands on the first answer instead of <body>.
  await vi.waitFor(() => expect(focused()).toBe(`${uk.sources.yes}: SoftServe`))

  await userEvent.click(screen.getByRole('button', { name: `${uk.sources.yes}: SoftServe` }))
  expect(last().resolved.SoftServe).toMatchObject({ status: 'found', confirmed: true })
  expect(screen.getByText(uk.sources.confirmed)).toBeTruthy()
  await vi.waitFor(() => expect(focused()).toBe(`${uk.sources.change}: SoftServe`))

  await userEvent.click(screen.getByRole('button', { name: `${uk.sources.change}: SoftServe` }))
  expect(last().resolved.SoftServe).toMatchObject({ confirmed: false })
  await vi.waitFor(() => expect(focused()).toBe(`${uk.sources.yes}: SoftServe`))

  await userEvent.click(screen.getByRole('button', { name: `${uk.sources.no}: SoftServe` }))
  expect(last().resolved.SoftServe).toEqual({ status: 'not_found' })
  expect(screen.getAllByText(uk.sources.notFound)).toHaveLength(2)
  await vi.waitFor(() => expect(focused()).toBe(`${uk.sources.retry}: SoftServe`))

  await userEvent.click(screen.getByRole('button', { name: `${uk.sources.retry}: SoftServe` }))
  expect(last().resolved).toEqual({ Nowhere: { status: 'not_found' } })
  const again = screen.getByRole('button', { name: uk.sources.resolveButton })
  await vi.waitFor(() => expect(document.activeElement).toBe(again))
})

test('edits made while a resolve runs survive its result', async () => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  mockApi(async () => {
    await gate
    return report([{ name: 'SoftServe', company: 'SoftServe Inc', url: 'https://career.softserveinc.com/' }])
  })
  const { last } = setup({ ...empty(), custom: ['SoftServe'] })
  await userEvent.click(screen.getByRole('button', { name: uk.sources.resolveButton }))
  await userEvent.click(screen.getAllByRole('switch')[0])
  release()
  await screen.findByText(/SoftServe Inc/)
  expect(last().boards.djinni).toBe(false)
  expect(last().resolved.SoftServe).toMatchObject({ status: 'found' })
})

test('a name removed while a resolve runs is not brought back by its answer', async () => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  mockApi(async () => {
    await gate
    return report([
      { name: 'SoftServe', company: 'SoftServe Inc', url: 'https://career.softserveinc.com/' },
      { name: 'EPAM', company: 'EPAM Systems', url: 'https://careers.epam.com/' },
    ])
  })
  const { last } = setup({ ...empty(), custom: ['SoftServe', 'EPAM'] })
  await userEvent.click(screen.getByRole('button', { name: uk.sources.resolveButton }))
  await userEvent.click(screen.getByRole('button', { name: uk.chip.remove('SoftServe') }))
  release()
  await screen.findByText(/EPAM Systems/)
  expect(screen.queryByText(/SoftServe Inc/)).toBeNull()
  expect(last().custom).toEqual(['EPAM'])
  expect(Object.keys(last().resolved)).toEqual(['EPAM'])
})

test('retrying the only answered name sends focus back to Resolve', async () => {
  const { last } = setup({ ...empty(), custom: ['Nowhere'], resolved: { Nowhere: { status: 'not_found' } } })
  await userEvent.click(screen.getByRole('button', { name: `${uk.sources.retry}: Nowhere` }))
  expect(last().resolved).toEqual({})
  const resolve = screen.getByRole('button', { name: uk.sources.resolveButton })
  await vi.waitFor(() => expect(document.activeElement).toBe(resolve))
})

test('an answer given just before the card unmounts does not move focus', async () => {
  const found = {
    status: 'found' as const,
    company: 'SoftServe',
    url: 'https://softserve.com',
    host: 'softserve.com',
    confirmed: false,
  }
  setup({ ...empty(), custom: ['SoftServe'], resolved: { SoftServe: found } })
  screen.getByRole('button', { name: `${uk.sources.yes}: SoftServe` }).click()
  cleanup()
  await new Promise(r => requestAnimationFrame(r))
  expect(document.activeElement).toBe(document.body)
})

test('resolve error is shown', async () => {
  mockApi(apiError(401, 'authentication_error'))
  const { changes } = setup({ ...empty(), custom: ['SoftServe'] })
  await userEvent.click(screen.getByRole('button', { name: uk.sources.resolveButton }))
  expect((await screen.findByRole('alert')).textContent).toBe(uk.errors.auth)
  expect(changes).toHaveLength(0)
  expect((screen.getByRole('button', { name: uk.sources.resolveButton }) as HTMLButtonElement).disabled).toBe(false)
})

test('module load failure is shown', async () => {
  vi.doMock('../providers/anthropic/index.ts', () => {
    throw new Error('chunk failed')
  })
  setup({ ...empty(), custom: ['SoftServe'] })
  await userEvent.click(screen.getByRole('button', { name: uk.sources.resolveButton }))
  expect((await screen.findByRole('alert')).textContent).toBe(uk.moduleFailed)
})

test('removing a chip forgets its resolution', async () => {
  const found = {
    status: 'found' as const,
    company: 'SoftServe',
    url: 'https://softserve.com',
    host: 'softserve.com',
    confirmed: true,
  }
  const { last } = setup({
    ...empty(),
    custom: ['SoftServe', 'EPAM'],
    resolved: { SoftServe: found, EPAM: { status: 'not_found' } },
    lastSearched: { SoftServe: 5, EPAM: 6 },
  })
  await userEvent.click(screen.getByRole('button', { name: uk.chip.remove('SoftServe') }))
  expect(last().custom).toEqual(['EPAM'])
  expect(last().resolved).toEqual({ EPAM: { status: 'not_found' } })
  expect(last().lastSearched).toEqual({ EPAM: 6 })
})

test('names are resolved 10 at a time; the rest wait for the next round', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `Company${i}`)
  const { requests } = mockApi(report(names.slice(0, 10).map(name => ({ name, company: null, url: null }))))
  setup({ ...empty(), custom: names })
  expect(screen.getByText(uk.sources.resolveMore(2), { exact: false })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: uk.sources.resolveButton }))
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  const asked = (requests[0].body.messages as { content: string }[])[0].content
  expect(asked).toContain('Company9')
  expect(asked).not.toContain('Company10')
  // The first ten are answered (not found here), so the box moves on to the last two.
  expect(await screen.findByText(/Company10, Company11/)).toBeTruthy()
  await vi.waitFor(() => expect(document.activeElement?.closest('li')?.dataset.name).toBe('Company0'))
  expect(screen.queryByText(uk.sources.resolveMore(2), { exact: false })).toBeNull()
})

test('the counter allows up to 100 sources', () => {
  setup({ ...empty(), custom: ['a.com'] })
  expect(screen.getByText('1 / 100')).toBeTruthy()
})

test('Top-50: switch on, pick company types, see the count and the data source', async () => {
  const { last } = setup()
  const top = screen.getByRole('switch', { name: new RegExp(uk.sources.top50Label) })
  expect(screen.queryByRole('group', { name: uk.sources.top50Types })).toBeNull()
  await userEvent.click(top)
  expect(last().top50).toEqual({ on: true, types: [] })

  const group = within(screen.getByRole('group', { name: uk.sources.top50Types }))
  expect(group.getByRole('button', { name: uk.sources.top50All }).getAttribute('aria-pressed')).toBe('true')
  await userEvent.click(group.getByRole('button', { name: uk.sources.top50Type.product }))
  expect(last().top50.types).toEqual(['product'])
  expect(group.getByRole('button', { name: uk.sources.top50All }).getAttribute('aria-pressed')).toBe('false')
  await userEvent.click(group.getByRole('button', { name: uk.sources.top50Type.hybrid }))
  expect(last().top50.types).toEqual(['product', 'hybrid'])
  await userEvent.click(group.getByRole('button', { name: uk.sources.top50Type.product }))
  expect(last().top50.types).toEqual(['hybrid'])
  await userEvent.click(group.getByRole('button', { name: uk.sources.top50All }))
  expect(last().top50.types).toEqual([])

  const link = screen.getByRole('link', { name: new RegExp(uk.sources.top50Source) }) as HTMLAnchorElement
  expect(link.href).toContain('dou.ua/lenta/articles/top-50-')
  expect(link.rel).toBe('noopener noreferrer')
  expect(screen.getByText(/літо 2026 · 49 компаній/)).toBeTruthy()
})

test('the same page written another way is a duplicate', async () => {
  const { last } = setup()
  await userEvent.type(input(), 'https://career.sigma.software{Enter}')
  await userEvent.type(input(), 'Career.Sigma.Software/{Enter}')
  expect(last().custom).toEqual(['https://career.sigma.software'])
  expect(screen.getByText('1 / 100')).toBeTruthy()
})

const web3Section = () => screen.getByText(uk.sources.web3Title).closest('details')!

test('web3 section: collapsed by default, opens on click, counts the boards that are on', async () => {
  const { last } = setup()
  const details = web3Section()
  expect(details.open).toBe(false)
  await userEvent.click(screen.getByText(uk.sources.web3Title))
  expect(details.open).toBe(true)
  expect(screen.queryByText(uk.sources.web3On(1))).toBeNull()
  await userEvent.click(within(details).getByText('Solana Jobs', { selector: 'b' }))
  expect(last().boards).toEqual({ djinni: true, dou: true, solana: true, web3career: false })
  expect(screen.getByText(uk.sources.web3On(1))).toBeTruthy()
  // Switching the last web3 board off leaves the section open under the user's hand.
  await userEvent.click(within(details).getByText('Solana Jobs', { selector: 'b' }))
  expect(last().boards.solana).toBe(false)
  expect(details.open).toBe(true)
})

test('web3 section starts open when a web3 board is on', () => {
  setup({ ...empty(), boards: { djinni: false, dou: false, solana: false, web3career: true } })
  expect(web3Section().open).toBe(true)
  expect(screen.getByText(uk.sources.web3On(1))).toBeTruthy()
  // Nothing else is on, so there is no budget warning.
  expect(screen.queryByText(uk.sources.web3Shared)).toBeNull()
})

test('"web3 only" turns off Djinni, DOU and Top-50 and leaves the web3 boards on', async () => {
  const { last } = setup({
    ...empty(),
    boards: { djinni: true, dou: true, solana: true, web3career: true },
    top50: { on: true, types: ['product'] },
  })
  expect(screen.getByText(uk.sources.web3On(2))).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: uk.sources.web3Only }))
  expect(last().boards).toEqual({ djinni: false, dou: false, solana: true, web3career: true })
  expect(last().top50).toEqual({ on: false, types: ['product'] })
  expect(screen.queryByText(uk.sources.web3Shared)).toBeNull()
})

test('the warning shows when only Top-50 shares the budget', () => {
  setup({ ...empty(), boards: { djinni: false, dou: false, solana: true, web3career: false }, top50: { on: true, types: [] } })
  expect(screen.getByText(uk.sources.web3Shared)).toBeTruthy()
})
