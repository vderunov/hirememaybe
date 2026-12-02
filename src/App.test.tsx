import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { uk } from './locales/uk.ts'
import { apiError, json, message, mockApi, sse, text, toolUse } from './test/api.ts'

beforeEach(() => {
  // jsdom lacks these scrolling APIs.
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.scrollTo = vi.fn()
  vi.resetModules()
})

afterEach(() => {
  vi.doUnmock('./providers/anthropic/index.ts')
  vi.doUnmock('./i18n.ts')
  vi.unstubAllGlobals()
})

// App reads settings once at module load, so each test imports a fresh copy after preparing storage.
async function renderApp() {
  const { App } = await import('./App.tsx')
  render(<App />)
  return userEvent.setup()
}

const keyInput = () => screen.getByLabelText(/^API ключ/) as HTMLInputElement
const pill = (text: string) => screen.getByText(text, { selector: 'span' })
const tab = (name: RegExp | string) => screen.getByRole('button', { name })
const runButton = () => within(screen.getByRole('complementary')).getByRole('button')

const job = (n: number, title: string, matchScore: number) => ({
  url: `https://jobs.dou.ua/companies/acme/vacancies/${n}`,
  title,
  company: 'Acme',
  location: 'Київ',
  remote: true,
  seniority: 'senior',
  salary: null,
  matchScore,
  matchReason: 'Стек збігається.',
})

// First turn saves jobs, the next one finishes with a summary.
const searchReplies = (jobs: ReturnType<typeof job>[]) => (body: Record<string, unknown>) =>
  (body.messages as unknown[]).length === 1
    ? sse(message([toolUse('save_jobs', { jobs })], 'tool_use', { output_tokens: 100 }))
    : sse(message([text('Готово.')]))

test('initial state: no key, search blocked, hero visible', async () => {
  await renderApp()
  expect(pill(uk.app.keyPill.empty)).toBeTruthy()
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(uk.app.heroStart + uk.app.heroAccent)
  expect(runButton().textContent).toBe(uk.run.needKey)
  expect(screen.getByText(uk.app.footer)).toBeTruthy()
  expect(screen.getByRole('link', { name: uk.app.source }).getAttribute('href')).toBe('https://github.com/vderunov/hirememaybe')
  expect(screen.getByRole('link', { name: 'GitHub' }).getAttribute('href')).toBe('https://github.com/vderunov/hirememaybe')
  expect(tab(uk.app.tabSearch).getAttribute('aria-current')).toBe('page')
})

test('remembered key is restored and marked unchecked', async () => {
  localStorage.setItem('hmm:v1:remember', '1')
  localStorage.setItem('hmm:v1:apiKey', 'sk-ant-saved')
  await renderApp()
  expect(keyInput().value).toBe('sk-ant-saved')
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
})

test('checking a key: ok, then error', async () => {
  mockApi(json({ id: 'claude-sonnet-5-5', type: 'model' }), apiError(401, 'authentication_error'))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-good')
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
  await user.click(screen.getByRole('button', { name: uk.key.check }))
  expect(await screen.findByText(uk.app.keyPill.ok, { selector: 'span' })).toBeTruthy()

  await user.click(screen.getByRole('button', { name: uk.key.check }))
  expect(await screen.findByText(uk.app.keyPill.error, { selector: 'span' })).toBeTruthy()
  expect(screen.getByText(uk.errors.auth)).toBeTruthy()
})

test('a check answer that arrives after the key changed is ignored', async () => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  mockApi(async () => {
    await gate
    return json({ id: 'claude-sonnet-5-5', type: 'model' })
  })
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-a')
  await user.click(screen.getByRole('button', { name: uk.key.check }))
  expect(await screen.findByRole('button', { name: uk.key.checking })).toBeTruthy()
  await user.type(keyInput(), 'b')
  release()
  await vi.waitFor(() => expect(screen.getByRole('button', { name: uk.key.check })).toBeTruthy())
  await new Promise(r => setTimeout(r, 20))
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
})

test('changing the model resets a checked key; with no key it stays empty', async () => {
  mockApi(json({ id: 'claude-sonnet-5-5', type: 'model' }))
  const user = await renderApp()
  const model = screen.getByRole('combobox', { name: new RegExp(uk.key.model) })
  await user.selectOptions(model, 'claude-haiku-5-5')
  expect(pill(uk.app.keyPill.empty)).toBeTruthy()
  expect(localStorage.getItem('hmm:v1:model')).toBe('claude-haiku-5-5')

  await user.type(keyInput(), 'sk-ant-x')
  await user.click(screen.getByRole('button', { name: uk.key.check }))
  await screen.findByText(uk.app.keyPill.ok, { selector: 'span' })
  await user.selectOptions(model, 'claude-opus-5-5')
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
})

test('remember and forget the key', async () => {
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  expect(sessionStorage.getItem('hmm:v1:key:anthropic')).toBe('sk-ant-x')
  await user.click(screen.getByLabelText(uk.key.remember))
  expect(localStorage.getItem('hmm:v1:key:anthropic')).toBe('sk-ant-x')
  expect(sessionStorage.getItem('hmm:v1:key:anthropic')).toBeNull()
  await user.click(screen.getByRole('button', { name: uk.key.forget }))
  expect(keyInput().value).toBe('')
  expect(localStorage.getItem('hmm:v1:key:anthropic')).toBeNull()
  expect(pill(uk.app.keyPill.empty)).toBeTruthy()
})

test('switching providers keeps a key for each and picks the provider’s default model', async () => {
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.click(screen.getByRole('button', { name: 'OpenAI' }))
  expect(keyInput().value).toBe('')
  expect(pill(uk.app.keyPill.empty)).toBeTruthy()
  expect((screen.getByRole('combobox', { name: new RegExp(uk.key.model) }) as HTMLSelectElement).value).toBe('gpt-6.2-sol')
  expect(localStorage.getItem('hmm:v1:model')).toBe('gpt-6.2-sol')

  await user.type(keyInput(), 'sk-proj-y')
  await user.click(screen.getByRole('button', { name: 'Claude' }))
  expect(keyInput().value).toBe('sk-ant-x')
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
  expect(sessionStorage.getItem('hmm:v1:key:openai')).toBe('sk-proj-y')
})

test('a key pasted under the wrong provider moves with the switch', async () => {
  const user = await renderApp()
  await user.type(keyInput(), 'sk-proj-y')
  await user.click(screen.getByRole('button', { name: uk.key.switchTo('OpenAI') }))
  expect(screen.getByRole('button', { name: 'OpenAI' }).getAttribute('aria-pressed')).toBe('true')
  expect(keyInput().value).toBe('sk-proj-y')
  expect(sessionStorage.getItem('hmm:v1:key:anthropic')).toBeNull()
  expect(sessionStorage.getItem('hmm:v1:key:openai')).toBe('sk-proj-y')
})

test('search end to end: cards, tracker, seen jobs, status from a card', async () => {
  const { requests } = mockApi(searchReplies([job(1, 'Senior React', 91), job(2, 'Frontend Dev', 64)]))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  expect(runButton().textContent).toBe(uk.run.start)

  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  // Results are scrolled into view on the next frame.
  await vi.waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' }))
  expect(screen.getByText(uk.app.preparing)).toBeTruthy()
  expect(screen.getByText(uk.agent.saved(2, 2))).toBeTruthy()
  expect(screen.getAllByRole('article').map(a => within(a).getByRole('heading').textContent)).toEqual([
    'Senior React',
    'Frontend Dev',
  ])
  expect(screen.queryByText(uk.results.seen)).toBeNull()
  expect(tab(/Мої вакансії/).textContent).toContain('2')
  expect(runButton().textContent).toBe(uk.run.start)
  expect(requests).toHaveLength(2)

  await user.selectOptions(screen.getByRole('combobox', { name: uk.results.status('Senior React') }), 'applied')

  await user.click(runButton())
  await vi.waitFor(() => expect(requests).toHaveLength(4))
  expect(await screen.findAllByText(uk.results.seen)).toHaveLength(2)
  expect((screen.getByRole('combobox', { name: uk.results.status('Senior React') }) as HTMLSelectElement).value).toBe('applied')

  await user.click(tab(/Мої вакансії/))
  expect(tab(/Мої вакансії/).getAttribute('aria-current')).toBe('page')
  const funnel = within(screen.getByRole('group', { name: uk.tracker.filterLabel }))
  expect(funnel.getByRole('button', { name: new RegExp(uk.statuses.applied) }).textContent).toBe(`1${uk.statuses.applied}`)
  expect(JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs).toHaveLength(2)

  await user.click(tab(uk.app.tabSearch))
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(uk.app.heroStart + uk.app.heroAccent)
})

test('a job whose page the agent opens after saving it loses "may be closed" in the card and the tracker; others keep it', async () => {
  const saved = job(1, 'Senior React', 91)
  const fetched = {
    type: 'web_fetch_tool_result',
    tool_use_id: 'srvtoolu_1',
    content: {
      type: 'web_fetch_result',
      url: saved.url,
      retrieved_at: new Date().toISOString(),
      content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'Senior React' } },
    },
  }
  mockApi(body =>
    (body.messages as unknown[]).length === 1
      ? sse(message([toolUse('save_jobs', { jobs: [saved, job(2, 'Frontend Dev', 64)] })], 'tool_use'))
      : sse(
          message([
            { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_fetch', input: { url: saved.url } },
            fetched,
            text('Готово.'),
          ]),
        ),
  )
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText(uk.agent.rechecked(1))).toBeTruthy()
  // Only the opened one is verified; the other still may be closed.
  expect(screen.getAllByText(uk.results.unverified)).toHaveLength(1)
  const cards = screen.getAllByRole('article')
  expect(within(cards[0]).queryByText(uk.results.unverified)).toBeNull()
  expect(within(cards[1]).getByText(uk.results.unverified)).toBeTruthy()
  const stored = JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs
  expect(stored.map((j: { verified: boolean }) => j.verified)).toEqual([true, false])
})

test('search error is shown in results', async () => {
  mockApi(apiError(401, 'authentication_error'))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText(uk.errors.auth, { selector: 'p' })).toBeTruthy()
  expect(runButton().textContent).toBe(uk.run.start)
})

test('stop aborts a running search', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_: unknown, init: RequestInit) =>
        new Promise((_, reject) =>
          init.signal!.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError'))),
        ),
    ),
  )
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText(uk.results.phases.thinking)).toBeTruthy()
  // Two stop buttons while running: the panel and the results header.
  expect(runButton().textContent).toBe(uk.run.stop)
  // A stop in the first second is ignored (a double Enter on the start button must not cancel the search).
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 500)
  await user.click(screen.getByRole('button', { name: uk.results.stop }))
  expect(screen.queryByText(uk.agent.stopped)).toBeNull()
  // Both look inactive in the first second, then become ordinary buttons.
  const stopButtons = () => [runButton(), screen.getByRole('button', { name: uk.results.stop })]
  expect(stopButtons().map(b => b.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
  await vi.waitFor(() => expect(stopButtons().map(b => b.getAttribute('aria-disabled'))).toEqual([null, null]), {
    timeout: 2000,
  })
  clock.mockReturnValue(now + 1500)
  await user.click(screen.getByRole('button', { name: uk.results.stop }))
  expect(await screen.findByText(uk.agent.stopped)).toBeTruthy()
  expect(screen.queryByText(uk.results.phases.thinking)).toBeNull()

  // The panel's stop button aborts too.
  await user.click(runButton())
  await screen.findByText(uk.results.phases.thinking)
  clock.mockReturnValue(now + 5000)
  await user.click(runButton())
  expect(await screen.findByText(uk.agent.stopped)).toBeTruthy()
})

test('search module load failure', async () => {
  vi.doMock('./providers/anthropic/index.ts', () => {
    throw new Error('chunk failed')
  })
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText(uk.moduleFailed)).toBeTruthy()
})

test('key check module load failure', async () => {
  vi.doMock('./providers/anthropic/index.ts', () => {
    throw new Error('chunk failed')
  })
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.click(screen.getByRole('button', { name: uk.key.check }))
  expect(await screen.findByText(uk.moduleFailed)).toBeTruthy()
  expect(pill(uk.app.keyPill.error)).toBeTruthy()
})

test('tracker empty state leads back to search', async () => {
  const user = await renderApp()
  expect(tab(uk.app.tabTracker).textContent!.trim()).toBe(uk.app.tabTracker)
  expect(document.title).toBe('hire me, maybe')
  await user.click(tab(uk.app.tabTracker))
  expect(document.title).toBe(`${uk.app.tabTracker} · hire me, maybe`)
  await user.click(screen.getByRole('button', { name: uk.tracker.toSearch }))
  expect(tab(uk.app.tabSearch).getAttribute('aria-current')).toBe('page')
  expect(document.title).toBe('hire me, maybe')
})

test('language toggle calls setLang', async () => {
  const setLang = vi.fn()
  vi.doMock('./i18n.ts', async importOriginal => ({ ...(await importOriginal<typeof import('./i18n.ts')>()), setLang }))
  const user = await renderApp()
  const group = within(screen.getByRole('group', { name: uk.app.langLabel }))
  expect(group.getByRole('button', { name: 'UK' }).getAttribute('aria-pressed')).toBe('true')
  expect(group.getByRole('button', { name: 'EN' }).getAttribute('aria-pressed')).toBe('false')
  await user.click(group.getByRole('button', { name: 'EN' }))
  expect(setLang).toHaveBeenCalledWith('en')
})

test('source changes are saved', async () => {
  const user = await renderApp()
  await user.click(screen.getAllByRole('switch')[1])
  expect(JSON.parse(localStorage.getItem('hmm:v1:sources')!).boards).toEqual({ djinni: true, dou: false })
})

test('changing a status in the tracker tab is saved', async () => {
  const saved = {
    ...job(1, 'Senior React', 90),
    host: 'jobs.dou.ua',
    status: 'new',
    note: '',
    foundAt: '2026-11-30T10:00:00.000Z',
    appliedAt: null,
    updatedAt: '2026-11-30T10:00:00.000Z',
  }
  localStorage.setItem('hmm:v1:tracker', JSON.stringify({ version: 1, jobs: [saved] }))
  const user = await renderApp()
  await user.click(tab(new RegExp(uk.app.tabTracker)))
  await user.selectOptions(screen.getByLabelText(uk.results.status('Senior React')), 'interview')
  const stored = JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs[0]
  expect(stored.status).toBe('interview')
})

test('a full browser storage is reported instead of breaking the search', async () => {
  mockApi(searchReplies([job(1, 'Senior React', 91)]))
  const setItem = Storage.prototype.setItem
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (key === 'hmm:v1:tracker') throw new DOMException('quota', 'QuotaExceededError')
    return setItem.call(this, key, value)
  })
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toBe(uk.storageFull)
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.getByText(uk.results.agentSays.trim())).toBeTruthy()
})

test('a successful search marks an unchecked key as working; reduced motion scrolls without animation', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
  localStorage.setItem('hmm:v1:remember', '1')
  localStorage.setItem('hmm:v1:apiKey', 'sk-ant-saved')
  mockApi(searchReplies([job(1, 'Senior React', 91)]))
  const user = await renderApp()
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  expect(pill(uk.app.keyPill.ok)).toBeTruthy()
  await vi.waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto' }))
})

test('a finished search moves its custom sources to the back of the rotation; a failed one does not', async () => {
  localStorage.setItem('hmm:v1:sources', JSON.stringify({ boards: { djinni: false, dou: true }, custom: ['acme.com/jobs'] }))
  mockApi(searchReplies([job(1, 'Senior React', 91)]))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  const stored = JSON.parse(localStorage.getItem('hmm:v1:sources')!)
  expect(typeof stored.lastSearched['acme.com/jobs']).toBe('number')

  localStorage.removeItem('hmm:v1:sources')
  mockApi(apiError(400, 'invalid_request_error', 'nope'))
  await user.click(runButton())
  expect(await screen.findByText(uk.errors.api(400, 'nope'))).toBeTruthy()
  expect(localStorage.getItem('hmm:v1:sources')).toBeNull()
})

test('a finished Top-50 search moves its companies to the back of the rotation', async () => {
  localStorage.setItem(
    'hmm:v1:sources',
    JSON.stringify({ boards: { djinni: false, dou: false }, top50: { on: true, types: ['hybrid'] } }),
  )
  mockApi(searchReplies([]))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  const stored = JSON.parse(localStorage.getItem('hmm:v1:sources')!)
  expect(Object.keys(stored.lastSearched).every(k => k.startsWith('top50:'))).toBe(true)
  expect(Object.keys(stored.lastSearched).length).toBeGreaterThan(0)
})

test('a skip link leads to the main content', async () => {
  await renderApp()
  const skip = screen.getByRole('link', { name: uk.app.skip })
  expect(skip.getAttribute('href')).toBe('#main')
  const main = document.getElementById('main')!
  expect(main.tagName).toBe('MAIN')
  expect(main.tabIndex).toBe(-1)
})

test('switching views opens the new one at its top', async () => {
  const user = await renderApp()
  document.documentElement.scrollTop = 600
  await user.click(tab(/Мої вакансії/))
  expect(document.documentElement.scrollTop).toBe(0)
  document.documentElement.scrollTop = 600
  await user.click(tab(uk.app.tabSearch))
  expect(document.documentElement.scrollTop).toBe(0)
})

test('a reload keeps the open view, and the badge counts only new jobs', async () => {
  const tracked = (n: number, status: string) => ({
    ...job(n, `Job ${n}`, 80),
    host: 'jobs.dou.ua',
    status,
    note: '',
    foundAt: '2026-11-30T10:00:00.000Z',
    appliedAt: null,
    updatedAt: '2026-11-30T10:00:00.000Z',
  })
  localStorage.setItem('hmm:v1:tracker', JSON.stringify({ version: 1, jobs: [tracked(1, 'new'), tracked(2, 'applied')] }))
  sessionStorage.setItem('hmm:v1:view', 'tracker')
  const user = await renderApp()
  expect(tab(/Мої вакансії/).getAttribute('aria-current')).toBe('page')
  expect(tab(/Мої вакансії/).textContent).toBe(`${uk.app.tabTracker} 1${uk.app.fresh(1)}`)
  await user.click(tab(uk.app.tabSearch))
  expect(sessionStorage.getItem('hmm:v1:view')).toBe('search')
})

test('the blocked run button takes the user to the field that unblocks it', async () => {
  const user = await renderApp()
  await user.click(runButton())
  expect(document.activeElement).toBe(keyInput())
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
  await user.type(keyInput(), 'sk-ant-x')
  expect(runButton().textContent).toBe(uk.run.needCriteria)
  await user.click(runButton())
  expect(document.activeElement).toBe(screen.getByLabelText(uk.criteria.keywords))
  // With no source, it lands on the first board switch.
  for (const board of screen.getAllByRole('switch').slice(0, 2)) await user.click(board)
  expect(runButton().textContent).toBe(uk.run.needSource)
  await user.click(runButton())
  expect(document.activeElement).toBe(screen.getAllByRole('switch')[0])
})

test('the My jobs tab marks a due backup', async () => {
  const jobs = Array.from({ length: 20 }, (_, n) => ({
    ...job(n + 1, `Job ${n}`, 70),
    host: 'jobs.dou.ua',
    status: 'saved',
    note: '',
    foundAt: '2026-11-30T10:00:00.000Z',
    appliedAt: null,
    updatedAt: '2026-11-30T10:00:00.000Z',
  }))
  localStorage.setItem('hmm:v1:tracker', JSON.stringify({ version: 1, jobs }))
  await renderApp()
  expect(tab(/Мої вакансії/).textContent).toContain(uk.app.backupDue)
})

test('the first saved job asks the browser to keep the storage', async () => {
  const persist = vi.fn(async () => true)
  vi.stubGlobal('navigator', { ...navigator, storage: { persisted: async () => false, persist } })
  mockApi(searchReplies([job(1, 'Senior React', 91)]))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  await vi.waitFor(() => expect(persist).toHaveBeenCalledOnce())
})

// A tracked job, a profile and a key, with the tracker open: everything a comparison needs.
function seedFit() {
  const url = 'https://jobs.dou.ua/companies/acme/vacancies/7'
  localStorage.setItem(
    'hmm:v1:tracker',
    JSON.stringify({
      jobs: [
        { ...job(7, 'Senior React', 80), url },
        { ...job(8, 'Middle React', 70), url: `${url}8` },
      ],
    }),
  )
  localStorage.setItem(
    'hmm:v1:criteria',
    JSON.stringify({
      profile: { title: 'Frontend Developer', skills: ['React'], languages: [], summary: '', sources: ['resume'] },
    }),
  )
  sessionStorage.setItem('hmm:v1:apiKey', 'sk-ant-x')
  sessionStorage.setItem('hmm:v1:view', 'tracker')
  return url
}

test('a comparison from the tracker is saved with the job', async () => {
  const url = seedFit()
  // Both jobs are compared below; the fetched page only has to come from the same site.
  mockApi(
    json(
      message(
        [
          {
            type: 'web_fetch_tool_result',
            tool_use_id: 'srvtoolu_1',
            content: {
              type: 'web_fetch_result',
              url,
              content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'React' } },
            },
          },
          toolUse('report_fit', {
            found: true,
            summary: 'Твій React — головне.',
            items: [{ requirement: 'React', nice: false, status: 'have', note: '5 років' }],
          }),
        ],
        'tool_use',
      ),
    ),
  )
  const user = await renderApp()
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
  const [first, second] = screen.getAllByRole('button', { name: new RegExp(uk.fit.toggle) })
  await user.click(first)
  await user.click(screen.getByRole('button', { name: new RegExp(uk.fit.run) }))
  expect(await screen.findByText(uk.fit.groups.have)).toBeTruthy()
  const saved = JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs.find((j: { fit?: unknown }) => j.fit)
  expect(saved.fit.items[0].requirement).toBe('React')
  expect(saved.fit.lang).toBe('uk')
  // An answer proves the key works; a second one leaves it so.
  expect(pill(uk.app.keyPill.ok)).toBeTruthy()
  await user.click(second)
  const panel = document.getElementById(second.getAttribute('aria-controls')!) as HTMLElement
  await user.click(within(panel).getByRole('button', { name: new RegExp(uk.fit.run) }))
  await vi.waitFor(() => expect(screen.getAllByText(uk.fit.groups.have)).toHaveLength(2))
  expect(pill(uk.app.keyPill.ok)).toBeTruthy()
})

test('"I have this" adds the fact to the profile and moves the item; the comparison stays current', async () => {
  const url = seedFit()
  const tracker = JSON.parse(localStorage.getItem('hmm:v1:tracker')!)
  const criteria = JSON.parse(localStorage.getItem('hmm:v1:criteria')!)
  const { profileStamp } = await import('./fit.ts')
  const { sanitizeProfile } = await import('./criteria.ts')
  tracker.jobs[0].fit = {
    checkedAt: '2026-12-01T10:00:00.000Z',
    stamp: profileStamp(sanitizeProfile(criteria.profile)),
    lang: 'uk',
    summary: '',
    items: [{ requirement: 'GraphQL', nice: false, status: 'new', note: '' }],
  }
  localStorage.setItem('hmm:v1:tracker', JSON.stringify(tracker))
  const user = await renderApp()
  const row = screen.getAllByRole('listitem').find(li => li.getAttribute('data-url') === url) as HTMLElement
  await user.click(within(row).getByRole('button', { name: new RegExp(uk.fit.toggle) }))
  await user.click(within(row).getByRole('button', { name: `${uk.fit.mine}: GraphQL` }))
  expect(JSON.parse(localStorage.getItem('hmm:v1:criteria')!).profile.highlights).toEqual(['GraphQL'])
  const fit = JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs.find((j: { url: string }) => j.url === url).fit
  expect(fit.items[0]).toMatchObject({ status: 'have', mine: true })
  expect(within(row).getByText(uk.fit.mineNote)).toBeTruthy()
  expect(within(row).queryByText(uk.fit.stale)).toBeNull()
})

test('without a key, the comparison leads to the key field on the search page', async () => {
  seedFit()
  sessionStorage.removeItem('hmm:v1:apiKey')
  const user = await renderApp()
  await user.click(screen.getAllByRole('button', { name: new RegExp(uk.fit.toggle) })[0])
  await user.click(screen.getByRole('button', { name: new RegExp(uk.fit.needKey) }))
  await vi.waitFor(() => expect(document.activeElement).toBe(keyInput()))
  expect(tab(uk.app.tabSearch).getAttribute('aria-current')).toBe('page')
})

test('comparison module load failure', async () => {
  seedFit()
  vi.doMock('./providers/anthropic/index.ts', () => {
    throw new Error('chunk failed')
  })
  const user = await renderApp()
  await user.click(screen.getAllByRole('button', { name: new RegExp(uk.fit.toggle) })[0])
  await user.click(screen.getByRole('button', { name: new RegExp(uk.fit.run) }))
  expect((await screen.findByRole('alert')).textContent).toBe(uk.moduleFailed)
  vi.doUnmock('./providers/anthropic/index.ts')
})

test('a failed comparison saves nothing', async () => {
  seedFit()
  mockApi(apiError(401, 'authentication_error'))
  const user = await renderApp()
  await user.click(screen.getAllByRole('button', { name: new RegExp(uk.fit.toggle) })[0])
  await user.click(screen.getByRole('button', { name: new RegExp(uk.fit.run) }))
  expect((await screen.findByRole('alert')).textContent).toBe(uk.errors.auth)
  expect(JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs[0].fit).toBeUndefined()
})
