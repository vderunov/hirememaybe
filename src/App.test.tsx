import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { uk } from './locales/uk.ts'
import { apiError, json, message, mockApi, serverToolUse, sse, text, toolUse } from './test/api.ts'
import { CLEAR_PHRASE } from './ui/TrackerView.tsx'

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
// The header counter of what the key spent; its text is the screen-reader label and the amount.
const spent = () => within(screen.getByRole('banner')).getByRole('button', { name: new RegExp(uk.spend.label) }).textContent
const langButton = (name: 'UK' | 'EN') =>
  within(screen.getByRole('group', { name: uk.app.langLabel })).getByRole('button', {
    name: name === 'UK' ? 'UK Українська' : 'EN English',
  }) as HTMLButtonElement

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

// First turn saves jobs, the next one finishes with a summary. On Sonnet 5.5 a run costs about $0.10:
// 10k output tokens at $10/M, plus 20 input and 5 output tokens that round away.
const searchReplies = (jobs: ReturnType<typeof job>[]) => (body: Record<string, unknown>) =>
  (body.messages as unknown[]).length === 1
    ? sse(message([toolUse('save_jobs', { jobs })], 'tool_use', { output_tokens: 10_000 }))
    : sse(message([text('Готово.')]))

test('initial state: no key, search blocked, hero visible', async () => {
  await renderApp()
  expect(pill(uk.app.keyPill.empty)).toBeTruthy()
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(uk.app.heroStart + uk.app.heroAccent)
  expect(runButton().textContent).toBe(uk.run.needKey)
  expect(screen.getByText(uk.app.footer)).toBeTruthy()
  expect(screen.getByRole('link', { name: uk.app.source }).getAttribute('href')).toBe('https://github.com/vderunov/hirememaybe')
  expect(screen.getByRole('link', { name: 'GitHub' }).getAttribute('href')).toBe('https://github.com/vderunov/hirememaybe')
  expect(screen.getByRole('link', { name: 'LinkedIn' }).getAttribute('href')).toBe('https://www.linkedin.com/in/vderunov/')
  expect(tab(uk.app.tabSearch).getAttribute('aria-current')).toBe('page')
})

test('remembered key is restored and marked unchecked', async () => {
  localStorage.setItem('hmm:v1:remember', '1')
  localStorage.setItem('hmm:v1:apiKey', 'sk-ant-saved')
  await renderApp()
  expect(keyInput().value).toBe('sk-ant-saved')
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
})

test('a remembered OpenAI key comes back with its remembered model', async () => {
  localStorage.setItem('hmm:v1:remember', '1')
  localStorage.setItem('hmm:v1:model', 'gpt-6.2-astra')
  localStorage.setItem('hmm:v1:key:openai', 'sk-proj-saved')
  localStorage.setItem('hmm:v1:key:anthropic', 'sk-ant-other')
  await renderApp()
  expect(keyInput().value).toBe('sk-proj-saved')
  expect((screen.getByRole('combobox', { name: new RegExp(uk.key.model) }) as HTMLSelectElement).value).toBe('gpt-6.2-astra')
  expect(screen.getByRole('button', { name: 'OpenAI' }).getAttribute('aria-pressed')).toBe('true')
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

test('a checked key stays checked after a reload, for the model it was checked with', async () => {
  mockApi(json({ id: 'claude-sonnet-5-5', type: 'model' }), apiError(401, 'authentication_error'))
  let user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.click(screen.getByRole('button', { name: uk.key.check }))
  await screen.findByText(uk.app.keyPill.ok, { selector: 'span' })
  // Switching the language reloads the page.
  cleanup()
  vi.resetModules()
  user = await renderApp()
  expect(pill(uk.app.keyPill.ok)).toBeTruthy()
  // Another model was never checked with this key; back on the checked one it is ok again.
  const model = screen.getByRole('combobox', { name: new RegExp(uk.key.model) })
  await user.selectOptions(model, 'claude-opus-5-5')
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
  await user.selectOptions(model, 'claude-sonnet-5-5')
  expect(pill(uk.app.keyPill.ok)).toBeTruthy()
  // A failed check forgets it.
  await user.click(screen.getByRole('button', { name: uk.key.check }))
  await screen.findByText(uk.app.keyPill.error, { selector: 'span' })
  cleanup()
  vi.resetModules()
  await renderApp()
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

test('switching providers keeps a key and the last model for each', async () => {
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.click(screen.getByRole('button', { name: 'OpenAI' }))
  expect(keyInput().value).toBe('')
  expect(pill(uk.app.keyPill.empty)).toBeTruthy()
  expect((screen.getByRole('combobox', { name: new RegExp(uk.key.model) }) as HTMLSelectElement).value).toBe('gpt-6.2-sol')
  expect(localStorage.getItem('hmm:v1:model')).toBe('gpt-6.2-sol')

  await user.type(keyInput(), 'sk-proj-y')
  const model = () => (screen.getByRole('combobox', { name: new RegExp(uk.key.model) }) as HTMLSelectElement).value
  await user.selectOptions(screen.getByRole('combobox', { name: new RegExp(uk.key.model) }), 'gpt-6-luna')
  await user.click(screen.getByRole('button', { name: 'Claude' }))
  expect(keyInput().value).toBe('sk-ant-x')
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
  expect(sessionStorage.getItem('hmm:v1:key:openai')).toBe('sk-proj-y')
  // Claude was never given a model, so it gets its default; OpenAI gets back the one picked there.
  expect(model()).toBe('claude-sonnet-5-5')
  await user.selectOptions(screen.getByRole('combobox', { name: new RegExp(uk.key.model) }), 'claude-opus-5-5')
  await user.click(screen.getByRole('button', { name: 'OpenAI' }))
  expect(model()).toBe('gpt-6-luna')
  await user.click(screen.getByRole('button', { name: 'Claude' }))
  expect(model()).toBe('claude-opus-5-5')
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

test('a key of the other provider is never sent: no check, no search', async () => {
  const api = mockApi(json({ id: 'claude-sonnet-5-5', type: 'model' }))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-proj-y')
  expect((screen.getByRole('button', { name: uk.key.check }) as HTMLButtonElement).disabled).toBe(true)
  // A submit that gets past the disabled button (Enter, assistive tech) is refused by the check itself.
  fireEvent.submit(keyInput().closest('form') as HTMLFormElement)
  expect(runButton().textContent).toBe(uk.run.needKey)
  expect(api.requests).toHaveLength(0)
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()
})

test('a card request sends the key as it is now, the key itself not being a card prop', async () => {
  localStorage.setItem('hmm:v1:sources', JSON.stringify({ boards: { djinni: true, dou: true }, custom: ['SoftServe'] }))
  const { requests } = mockApi(json(message([toolUse('report_careers_pages', { results: [] })], 'tool_use')))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-new')
  await user.click(screen.getByRole('button', { name: uk.sources.resolveButton }))
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  expect(requests[0].headers.get('authorization')).toBe('Bearer sk-ant-new')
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
  expect(spent()).toBe(`${uk.spend.label}: ≈ $0.10`)

  await user.selectOptions(screen.getByRole('combobox', { name: uk.results.status('Senior React') }), 'applied')

  await user.click(runButton())
  await vi.waitFor(() => expect(requests).toHaveLength(4))
  expect(await screen.findAllByText(uk.results.seen)).toHaveLength(2)
  expect((screen.getByRole('combobox', { name: uk.results.status('Senior React') }) as HTMLSelectElement).value).toBe('applied')
  expect(spent()).toBe(`${uk.spend.label}: ≈ $0.20`)

  await user.click(tab(/Мої вакансії/))
  expect(tab(/Мої вакансії/).getAttribute('aria-current')).toBe('page')
  const funnel = within(screen.getByRole('group', { name: uk.tracker.filterLabel }))
  expect(funnel.getByRole('button', { name: new RegExp(uk.statuses.applied) }).textContent).toBe(`1${uk.statuses.applied}`)
  expect(JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs).toHaveLength(2)

  await user.click(tab(uk.app.tabSearch))
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(uk.app.heroStart + uk.app.heroAccent)
})

test('clearing the tracker also clears the finished search results', async () => {
  mockApi(searchReplies([job(1, 'Senior React', 91)]))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  expect(screen.getAllByRole('article')).toHaveLength(1)

  await user.click(tab(/Мої вакансії/))
  await user.click(screen.getByRole('button', { name: uk.tracker.clearAll }))
  await user.type(screen.getByRole('textbox', { name: `${uk.tracker.clearType} ${CLEAR_PHRASE}` }), `${CLEAR_PHRASE}{Enter}`)
  await user.click(tab(uk.app.tabSearch))
  expect(screen.queryAllByRole('article')).toHaveLength(0)
  expect(screen.queryByText('Готово.')).toBeNull()
})

test('a search still running keeps its results when the tracker is emptied', async () => {
  // The first turn saves a job; the second never answers, so the search stays running.
  mockApi(body =>
    (body.messages as unknown[]).length === 1
      ? sse(message([toolUse('save_jobs', { jobs: [job(1, 'Senior React', 91)] })], 'tool_use'))
      : new Promise<never>(() => {}),
  )
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByRole('article')).toBeTruthy()

  await user.click(tab(/Мої вакансії/))
  await user.click(screen.getByRole('button', { name: uk.tracker.clearAll }))
  await user.type(screen.getByRole('textbox', { name: `${uk.tracker.clearType} ${CLEAR_PHRASE}` }), `${CLEAR_PHRASE}{Enter}`)
  await user.click(tab(uk.app.tabSearch))
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(runButton().textContent).toBe(uk.run.stop)
})

test('a job whose page the agent opens after saving it loses "not confirmed" in the card and the tracker; others keep it', async () => {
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

test('the run cost stays priced with the model that ran when another model is picked', async () => {
  mockApi(searchReplies([job(1, 'Senior React', 91)]))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  const cost = () => screen.getByText(new RegExp(uk.results.tokens)).textContent
  expect(cost()).toContain('≈ $0.10')
  // Opus 5.5 costs twice as much per token; the finished run was on Sonnet.
  await user.selectOptions(screen.getByRole('combobox', { name: new RegExp(uk.key.model) }), 'claude-opus-5-5')
  expect(cost()).toContain('≈ $0.10')
})

test('a second search asks the agent to skip the tracked job and says it is already in the tracker', async () => {
  const saved = job(1, 'Senior React', 91)
  const fetch = (url: string, data: string) => [
    { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_fetch', input: { url } },
    {
      type: 'web_fetch_tool_result',
      tool_use_id: 'srvtoolu_1',
      content: {
        type: 'web_fetch_result',
        url,
        retrieved_at: new Date().toISOString(),
        content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data } },
      },
    },
  ]
  const first = mockApi(body =>
    (body.messages as unknown[]).length === 1
      ? sse(message([...fetch(saved.url, 'Senior React'), toolUse('save_jobs', { jobs: [saved] })], 'tool_use'))
      : sse(message([text('Готово.')])),
  )
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  expect(JSON.stringify(first.requests[0].body.messages)).not.toContain('Already in my tracker')

  // The second search sees the job in a listing and leaves it alone.
  const second = mockApi(() =>
    sse(message([...fetch('https://jobs.dou.ua/vacancies/?search=React', `<a href="${saved.url}/">`), text('Нового немає.')])),
  )
  await user.click(runButton())
  expect(await screen.findByText(uk.results.noNew(1))).toBeTruthy()
  const asked = JSON.stringify(second.requests[0].body.messages)
  expect(asked).toContain('## Already in my tracker')
  expect(asked).toContain(`- ${saved.url}`)
  expect(screen.queryByRole('article')).toBeNull()
  expect(JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs).toHaveLength(1)

  // Other keywords: the tracked job may fit them, so the agent is not told to skip it.
  const third = mockApi(() => sse(message([text('Нічого.')])))
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'Node{Enter}')
  await user.click(runButton())
  expect(await screen.findByText(uk.results.empty)).toBeTruthy()
  expect(JSON.stringify(third.requests[0].body.messages)).not.toContain('Already in my tracker')
})

test('a tracked job that may be closed is verified when a later search opens its page', async () => {
  const saved = job(1, 'Senior React', 91)
  const fetched = [
    { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_fetch', input: { url: saved.url } },
    {
      type: 'web_fetch_tool_result',
      tool_use_id: 'srvtoolu_1',
      content: {
        type: 'web_fetch_result',
        url: saved.url,
        retrieved_at: new Date().toISOString(),
        content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'Senior React' } },
      },
    },
  ]
  const { requests } = mockApi(searchReplies([saved]))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  expect(JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs[0].verified).toBe(false)

  // The second search opens the page before it saves the job again.
  mockApi(body =>
    (body.messages as unknown[]).length === 1
      ? sse(message([...fetched, toolUse('save_jobs', { jobs: [saved] })], 'tool_use'))
      : sse(message([text('Готово.')])),
  )
  await user.click(runButton())
  await vi.waitFor(() => expect(runButton().textContent).toBe(uk.run.start))
  expect(within(screen.getByRole('article')).queryByText(uk.results.unverified)).toBeNull()
  expect(requests).toHaveLength(2)
  await user.click(tab(/Мої вакансії/))
  expect(screen.getByRole('link', { name: 'Senior React' })).toBeTruthy()
  expect(screen.queryByText(uk.results.unverified, { exact: false })).toBeNull()
  expect(JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs[0].verified).toBe(true)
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
  localStorage.setItem('hmm:v1:sources', JSON.stringify({ boards: { djinni: false, dou: true }, custom: ['acme.com/jobs'] }))
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText(uk.results.phases.thinking)).toBeTruthy()
  // Switching language reloads the page, which would throw the running search away.
  // aria-disabled, not disabled: the buttons stay focusable and say why they do nothing.
  expect([langButton('UK'), langButton('EN')].map(b => b.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
  expect(langButton('EN').getAttribute('aria-describedby')).toBeTruthy()
  expect(document.getElementById(langButton('EN').getAttribute('aria-describedby')!)?.textContent).toBe(uk.app.langBusy)
  await user.click(langButton('EN'))
  expect(localStorage.getItem('hmm:v1:lang')).toBeNull()
  // Two stop buttons while running: the panel and the results header.
  expect(runButton().textContent).toBe(uk.run.stop)
  // A stop in the first second is ignored (a double Enter on the start button must not cancel the search).
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 500)
  await user.click(screen.getByRole('button', { name: uk.results.stop }))
  expect(screen.queryByRole('heading', { name: uk.results.stopped })).toBeNull()
  // Both look inactive in the first second, then become ordinary buttons.
  const stopButtons = () => [runButton(), screen.getByRole('button', { name: uk.results.stop })]
  expect(stopButtons().map(b => b.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
  await vi.waitFor(() => expect(stopButtons().map(b => b.getAttribute('aria-disabled'))).toEqual([null, null]), {
    timeout: 2000,
  })
  clock.mockReturnValue(now + 1500)
  await user.click(screen.getByRole('button', { name: uk.results.stop }))
  expect(await screen.findByRole('heading', { name: uk.results.stopped })).toBeTruthy()
  expect(screen.queryByText(uk.results.phases.thinking)).toBeNull()
  // Stopped before the first answer: no "nothing found" advice, and the key is still not proven to work.
  expect(screen.queryByText(uk.results.empty)).toBeNull()
  expect(pill(uk.app.keyPill.unchecked)).toBeTruthy()

  // The panel's stop button aborts too.
  await user.click(runButton())
  await screen.findByText(uk.results.phases.thinking)
  clock.mockReturnValue(now + 5000)
  await user.click(runButton())
  expect(await screen.findByRole('heading', { name: uk.results.stopped })).toBeTruthy()
  expect(langButton('EN').getAttribute('aria-disabled')).toBeNull()
  // A stopped search did not cover its sources, so they keep their place in the rotation.
  expect(JSON.parse(localStorage.getItem('hmm:v1:sources')!).lastSearched?.['acme.com/jobs']).toBeUndefined()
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

test('the language toggle saves the choice and reloads into it', async () => {
  const reload = vi.fn()
  vi.stubGlobal('location', { ...location, reload })
  const user = await renderApp()
  expect(langButton('UK').getAttribute('aria-pressed')).toBe('true')
  expect(langButton('EN').getAttribute('aria-pressed')).toBe('false')
  await user.click(langButton('UK'))
  expect(reload).not.toHaveBeenCalled()
  await user.click(langButton('EN'))
  expect(localStorage.getItem('hmm:v1:lang')).toBe('en')
  expect(reload).toHaveBeenCalledOnce()

  // What the reload shows: the page in English, EN pressed.
  cleanup()
  vi.resetModules()
  await renderApp()
  const { en } = await import('./locales/en.ts')
  const group = within(screen.getByRole('group', { name: en.app.langLabel }))
  expect(group.getByRole('button', { name: 'EN English' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(en.app.heroStart + en.app.heroAccent)
})

test('source changes are saved', async () => {
  const user = await renderApp()
  await user.click(screen.getAllByRole('switch')[1])
  expect(JSON.parse(localStorage.getItem('hmm:v1:sources')!).boards).toEqual({
    djinni: true,
    dou: false,
    solana: false,
    web3career: false,
  })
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

test('a full browser storage is reported instead of breaking the app; the alert goes once saves work again', async () => {
  mockApi(searchReplies([job(1, 'Senior React', 91)]))
  const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('quota', 'QuotaExceededError')
  })
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  expect(screen.getByRole('alert').textContent).toBe(uk.storageFull)
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toBe(uk.storageFull)
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.getByText(uk.results.agentSays.trim())).toBeTruthy()

  // Space freed: each store that failed is saved again on its next change, and only then the alert goes.
  quota.mockRestore()
  await user.selectOptions(screen.getByRole('combobox', { name: uk.results.status('Senior React') }), 'applied')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'Vue{Enter}')
  expect(screen.getByRole('alert').textContent).toBe(uk.storageFull)
  await user.click(screen.getAllByRole('switch')[1])
  expect(screen.queryByRole('alert')).toBeNull()
  expect(JSON.parse(localStorage.getItem('hmm:v1:tracker')!).jobs[0].status).toBe('applied')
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

test('a finished Top-50 search moves only the companies it opened to the back of the rotation', async () => {
  localStorage.setItem(
    'hmm:v1:sources',
    JSON.stringify({ boards: { djinni: false, dou: false }, top50: { on: true, types: ['hybrid'] } }),
  )
  // The agent opened FRACTAL's feed and MODUS X's vacancies page, then stopped: the rest of the batch waits.
  const opened = (url: string, id: string) => [
    serverToolUse('web_fetch', { url }, id),
    {
      type: 'web_fetch_tool_result',
      tool_use_id: id,
      content: {
        type: 'web_fetch_result',
        url,
        content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'rss' } },
      },
    },
  ]
  mockApi(body =>
    (body.messages as unknown[]).length === 1
      ? sse(
          message(
            [
              ...opened('https://jobs.dou.ua/vacancies/feeds/?search=FRACTAL', 'srvtoolu_1'),
              ...opened('https://jobs.dou.ua/companies/modus-x/vacancies/', 'srvtoolu_2'),
              ...opened('https://jobs.dou.ua/vacancies/feeds/?search=Unknown', 'srvtoolu_3'),
              toolUse('save_jobs', { jobs: [] }),
            ],
            'tool_use',
          ),
        )
      : sse(message([text('Готово.')])),
  )
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'React{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()
  const stored = JSON.parse(localStorage.getItem('hmm:v1:sources')!)
  expect(Object.keys(stored.lastSearched).sort()).toEqual(['top50:fractal', 'top50:modus-x'])
})

test('"search further" continues on Djinni after the last page the agent opened; new criteria start over', async () => {
  const djinni = 'https://djinni.co/jobs/?primary_keyword=HR&primary_keyword=Recruiter'
  const opened = (url: string, id: string) => [
    serverToolUse('web_fetch', { url }, id),
    {
      type: 'web_fetch_tool_result',
      tool_use_id: id,
      content: {
        type: 'web_fetch_result',
        url,
        content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'list' } },
      },
    },
  ]
  mockApi(body =>
    (body.messages as unknown[]).length === 1
      ? sse(message([...opened(djinni, 'srvtoolu_1'), ...opened(`${djinni}&page=2`, 'srvtoolu_2'), text('Готово.')]))
      : sse(message([text('Готово.')])),
  )
  const user = await renderApp()
  await user.type(keyInput(), 'sk-ant-x')
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'HR{Enter}')
  await user.click(runButton())
  expect(await screen.findByText('Готово.')).toBeTruthy()

  const found = { ...job(7, 'HR Generalist', 80), url: 'https://djinni.co/jobs/7-hr-generalist/' }
  const further = mockApi(body =>
    (body.messages as unknown[]).length === 1
      ? sse(message([...opened(`${djinni}&page=3`, 'srvtoolu_3'), toolUse('save_jobs', { jobs: [found] })], 'tool_use'))
      : sse(message([text('Далі.')])),
  )
  await user.click(screen.getByRole('button', { name: uk.results.more }))
  expect(await screen.findByText('Далі.')).toBeTruthy()
  const asked = JSON.stringify(further.requests[0].body.messages)
  expect(asked).toContain(`${djinni}&page=3 , ${djinni}&page=4`)
  // Djinni only: DOU cannot page, and the rest was searched by the first run.
  expect(asked).not.toContain('jobs.dou.ua/vacancies')
  // The tools are limited to the sources of this run.
  expect(JSON.stringify(further.requests[0].body.tools)).not.toContain('jobs.dou.ua')

  // It found jobs on page 3, so the next one starts at page 4.
  const next = mockApi(() => sse(message([text('Більше нічого.')])))
  await user.click(screen.getByRole('button', { name: uk.results.more }))
  expect(await screen.findByText('Більше нічого.')).toBeTruthy()
  expect(JSON.stringify(next.requests[0].body.messages)).toContain(`${djinni}&page=4 , ${djinni}&page=5`)
  // A further run that saved nothing has run out: no button to spend more on it.
  expect(screen.queryByRole('button', { name: uk.results.more })).toBeNull()

  // A new search brings it back; other criteria hide it, since their search starts from the first page.
  mockApi(() => sse(message([...opened(djinni, 'srvtoolu_4'), text('Знову.')])))
  await user.click(runButton())
  expect(await screen.findByText('Знову.')).toBeTruthy()
  expect(screen.getByRole('button', { name: uk.results.more })).toBeTruthy()
  await user.type(screen.getByLabelText(uk.criteria.keywords), 'QA{Enter}')
  expect(screen.queryByRole('button', { name: uk.results.more })).toBeNull()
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

test('the logo opens search', async () => {
  const user = await renderApp()
  await user.click(tab(/Мої вакансії/))
  document.documentElement.scrollTop = 600
  await user.click(tab('hire me, maybe'))
  expect(tab(uk.app.tabSearch).getAttribute('aria-current')).toBe('page')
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

test('blocked storage (SecurityError on every call): the app still renders and switches views', async () => {
  for (const method of ['getItem', 'setItem', 'removeItem'] as const)
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
  const user = await renderApp()
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(uk.app.heroStart + uk.app.heroAccent)
  await user.click(tab(/Мої вакансії/))
  expect(tab(/Мої вакансії/).getAttribute('aria-current')).toBe('page')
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
  seedFit()
  // Both jobs are compared below; each reply opens the page of the vacancy it was asked about.
  mockApi(body =>
    json(
      message(
        [
          {
            type: 'web_fetch_tool_result',
            tool_use_id: 'srvtoolu_1',
            content: {
              type: 'web_fetch_result',
              url: /URL: (\S+)/.exec((body.messages as { content: string }[])[0].content)![1],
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
        // About $0.10 a comparison on Sonnet 5.5.
        { output_tokens: 10_000 },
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
  expect(spent()).toBe(`${uk.spend.label}: ≈ $0.10`)
  await user.click(second)
  const panel = document.getElementById(second.getAttribute('aria-controls')!) as HTMLElement
  await user.click(within(panel).getByRole('button', { name: new RegExp(uk.fit.run) }))
  await vi.waitFor(() => expect(screen.getAllByText(uk.fit.groups.have)).toHaveLength(2))
  expect(pill(uk.app.keyPill.ok)).toBeTruthy()
  expect(spent()).toBe(`${uk.spend.label}: ≈ $0.20`)
})

test('with OpenAI, a job from a file on a site that is not a source is not compared', async () => {
  seedFit()
  // A file brought in one job on a source (DOU) and one elsewhere.
  const tracker = JSON.parse(localStorage.getItem('hmm:v1:tracker')!)
  tracker.jobs = [
    { ...tracker.jobs[0], fromFile: true },
    { ...tracker.jobs[1], url: 'https://jobs.evil.org/vacancies/8', fromFile: true },
  ]
  localStorage.setItem('hmm:v1:tracker', JSON.stringify(tracker))
  localStorage.setItem('hmm:v1:model', 'gpt-6.2-sol')
  sessionStorage.setItem('hmm:v1:key:openai', 'sk-proj-x')
  const api = mockApi(apiError(500, 'api_error'))
  const user = await renderApp()
  const buttons = screen.getAllByRole('button', { name: new RegExp(uk.fit.toggle) })
  const evil = buttons.find(
    b => b.closest('[data-url]')?.getAttribute('data-url') === 'https://jobs.evil.org/vacancies/8',
  ) as HTMLElement
  await user.click(evil)
  const panel = document.getElementById(evil.getAttribute('aria-controls')!) as HTMLElement
  await user.click(within(panel).getByRole('button', { name: new RegExp(uk.fit.run) }))
  expect(await within(panel).findByText(uk.fit.untrusted('jobs.evil.org', 'OpenAI'))).toBeTruthy()
  expect(api.requests).toHaveLength(0)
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
