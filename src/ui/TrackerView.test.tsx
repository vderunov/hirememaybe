import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Job } from '../agent/search.ts'
import { type Backup, loadBackup } from '../backup.ts'
import { uk } from '../locales/uk.ts'
import { addFound, type Tracker, update } from '../tracker.ts'
import type { FitCheck } from './FitPanel.tsx'
import { CLEAR_PHRASE, TrackerView } from './TrackerView.tsx'

const noFit: FitCheck = { profile: null, ready: true, cost: '$0.02', run: vi.fn(), goTo: vi.fn(), confirm: vi.fn() }

afterEach(() => {
  vi.useRealTimers()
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
  matchScore: 70,
  matchReason: '',
  verified: true,
  postedAt: null,
  ...patch,
})

function sample(): Tracker {
  let t = addFound({}, [
    job('https://jobs.dou.ua/1', { title: 'Senior React', salary: '$5000', matchScore: 90 }),
    job('https://www.djinni.co/2', { title: 'Frontend Dev' }),
  ])
  t = update(t, 'https://jobs.dou.ua/1', { status: 'applied', note: 'HR Олена' })
  // The list sorts by foundAt; both were found in the same call, so pin the order instead of racing the clock.
  t['https://www.djinni.co/2'] = { ...t['https://www.djinni.co/2'], foundAt: '2026-01-01T00:00:00.000Z' }
  return t
}

// Keeps tracker state like App does (each change applied at once to the latest tracker), and records every change.
function setup(initial: Tracker = sample(), initialBackup: Backup = loadBackup()) {
  const changes: Tracker[] = []
  const onSearch = vi.fn()
  // A change from outside the view, such as a search saving jobs.
  let apply: (update: (current: Tracker) => Tracker) => void = () => {}
  function Harness() {
    const [tracker, setTracker] = useState(initial)
    const latest = useRef(initial)
    const [backup, setBackup] = useState(initialBackup)
    apply = update => {
      const next = update(latest.current)
      latest.current = next
      changes.push(next)
      setTracker(next)
    }
    return (
      <main id="main" tabIndex={-1}>
        <TrackerView
          tracker={tracker}
          onChange={update => apply(update)}
          onSearch={onSearch}
          backup={backup}
          onBackup={setBackup}
          fitCheck={noFit}
        />
      </main>
    )
  }
  render(<Harness />)
  return { changes, onSearch, change: (update: (current: Tracker) => Tracker) => act(() => apply(update)) }
}

const filter = (label: string) =>
  within(screen.getByRole('group', { name: uk.tracker.filterLabel })).getByRole('button', { name: new RegExp(label) })

test('empty state: disabled exports and a way back to search', async () => {
  const { onSearch } = setup({})
  expect(screen.getByText(uk.tracker.empty)).toBeTruthy()
  expect((screen.getByRole('button', { name: uk.tracker.exportJson }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: uk.tracker.exportCsv }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByText(uk.tracker.count(0))).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: uk.tracker.toSearch }))
  expect(onSearch).toHaveBeenCalledOnce()
})

test('lists jobs, newest first, with details, dates and counts', () => {
  setup()
  const rows = screen.getAllByRole('listitem')
  expect(rows.map(r => within(r).getByRole('link').textContent)).toEqual(['Senior React ↗', 'Frontend Dev ↗'])
  const first = within(rows[0])
  expect(first.getByText(/\$5000/).textContent).toContain(uk.tracker.match(90))
  expect(first.getByText('HR Олена')).toBeTruthy()
  expect(first.getByText(/^відгук /)).toBeTruthy()
  expect(within(rows[1]).getByText(/djinni\.co/).textContent).not.toContain('www.')
  expect(within(rows[1]).queryByText(/^відгук /)).toBeNull()
  expect((first.getByRole('link') as HTMLAnchorElement).rel).toBe('noopener noreferrer')
  expect(filter(uk.tracker.all).textContent).toBe(`2${uk.tracker.all}`)
  expect(filter(uk.statuses.applied).textContent).toBe(`1${uk.statuses.applied}`)
  expect(screen.getByText(uk.tracker.count(2))).toBeTruthy()
  const exportJson = screen.getByRole('button', { name: uk.tracker.exportJson })
  expect(document.getElementById(exportJson.getAttribute('aria-describedby')!)!.textContent).toBe(uk.tracker.backupHint)
})

test('filters by status, shows a note when nothing matches', async () => {
  setup()
  await userEvent.click(filter(uk.statuses.new))
  expect(filter(uk.statuses.new).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByText(uk.tracker.count(1))).toBeTruthy()
  await userEvent.click(filter(uk.statuses.offer))
  expect(screen.getByText(uk.tracker.none)).toBeTruthy()
  await userEvent.click(filter(uk.tracker.all))
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
})

test('changing status updates the tracker', async () => {
  const { changes } = setup()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: uk.results.status('Frontend Dev') }), 'interview')
  expect(changes.at(-1)!['https://www.djinni.co/2'].status).toBe('interview')
})

test('note: opens, saves on blur, skips unchanged notes', async () => {
  const user = userEvent.setup()
  const { changes } = setup()
  const row = within(screen.getAllByRole('listitem')[1])
  const add = row.getByRole('button', { name: new RegExp(`^\\${uk.tracker.addNote}: `) })
  expect(add.getAttribute('aria-expanded')).toBe('false')
  await user.click(add)
  expect(add.getAttribute('aria-expanded')).toBe('true')
  const box = row.getByPlaceholderText(uk.tracker.notePlaceholder)
  expect(box.getAttribute('aria-label')).toBe(`${uk.tracker.note}: Frontend Dev`)
  expect(document.activeElement).toBe(box)
  await user.type(box, 'Співбесіда в пт{Enter}')
  await user.tab()
  expect(changes.at(-1)!['https://www.djinni.co/2'].note).toBe('Співбесіда в пт')
  expect(row.queryByPlaceholderText(uk.tracker.notePlaceholder)).toBeNull()

  // Re-open the first job's existing note and leave it unchanged.
  const first = within(screen.getAllByRole('listitem').find(li => li.textContent!.includes('Senior React'))!)
  const count = changes.length
  await user.click(first.getByRole('button', { name: new RegExp(`^${uk.tracker.note}: `) }))
  expect(first.queryByText('HR Олена', { selector: 'p' })).toBeNull() // shown in the textarea instead
  expect((first.getByPlaceholderText(uk.tracker.notePlaceholder) as HTMLTextAreaElement).value).toBe('HR Олена')
  await user.tab()
  expect(changes).toHaveLength(count)
  expect(first.getByText('HR Олена')).toBeTruthy()
})

test('delete asks to confirm, resets on blur, and hands focus to the next row or to main', async () => {
  const { changes } = setup()
  const confirmName = (title: string) => `${uk.tracker.sure} ${uk.tracker.sureHint(title)}`
  fireEvent.click(screen.getByRole('button', { name: uk.tracker.delete('Senior React') }))
  const confirm = screen.getByRole('button', { name: confirmName('Senior React') })
  fireEvent.blur(confirm)
  expect(screen.getByRole('button', { name: uk.tracker.delete('Senior React') })).toBe(confirm)
  expect(changes).toHaveLength(0)

  fireEvent.click(confirm)
  fireEvent.click(screen.getByRole('button', { name: confirmName('Senior React') }))
  expect(Object.keys(changes.at(-1)!)).toEqual(['https://www.djinni.co/2'])
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: uk.results.status('Frontend Dev') })),
  )

  fireEvent.click(screen.getByRole('button', { name: uk.tracker.delete('Frontend Dev') }))
  fireEvent.click(screen.getByRole('button', { name: confirmName('Frontend Dev') }))
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('main')))
})

test('a deleted job can be brought back as it was, status and note included', async () => {
  const initial = sample()
  const { changes } = setup(initial)
  const confirmName = (title: string) => `${uk.tracker.sure} ${uk.tracker.sureHint(title)}`
  fireEvent.click(screen.getByRole('button', { name: uk.tracker.delete('Senior React') }))
  fireEvent.click(screen.getByRole('button', { name: confirmName('Senior React') }))
  expect(screen.getByRole('status').textContent).toContain(uk.tracker.removedJob('Senior React'))

  fireEvent.click(screen.getByRole('button', { name: uk.tracker.restoreHint('Senior React') }))
  const back = changes.at(-1)!['https://jobs.dou.ua/1']
  expect(back).toEqual(initial['https://jobs.dou.ua/1'])
  expect(screen.queryByRole('button', { name: uk.tracker.restoreHint('Senior React') })).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('main'))
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
})

test('undo keeps a copy found again meanwhile', () => {
  const { changes, change } = setup()
  const confirmName = (title: string) => `${uk.tracker.sure} ${uk.tracker.sureHint(title)}`
  fireEvent.click(screen.getByRole('button', { name: uk.tracker.delete('Senior React') }))
  fireEvent.click(screen.getByRole('button', { name: confirmName('Senior React') }))
  change(current => addFound(current, [job('https://jobs.dou.ua/1', { title: 'Senior React v2' })]))
  fireEvent.click(screen.getByRole('button', { name: uk.tracker.restoreHint('Senior React') }))
  expect(changes.at(-1)!['https://jobs.dou.ua/1'].title).toBe('Senior React v2')
})

test('clear all deletes every job only after the phrase is typed', async () => {
  const user = userEvent.setup()
  const { changes } = setup()
  await user.click(filter(uk.statuses.applied))
  await user.click(screen.getByRole('button', { name: uk.tracker.clearAll }))
  const dialog = within(screen.getByRole('dialog', { name: uk.tracker.clearTitle }))
  expect(dialog.getByText(uk.tracker.clearText(2))).toBeTruthy()
  const confirm = dialog.getByRole('button', { name: uk.tracker.clearConfirm }) as HTMLButtonElement
  const phrase = dialog.getByRole('textbox', { name: `${uk.tracker.clearType} ${CLEAR_PHRASE}` })
  expect(confirm.disabled).toBe(true)

  // Enter with a wrong phrase does nothing.
  await user.type(phrase, 'clear al{Enter}')
  expect(confirm.disabled).toBe(true)
  expect(changes).toHaveLength(0)

  // Neither does a submit that goes around the disabled button, as form.requestSubmit() would.
  fireEvent.submit(phrase.closest('form') as HTMLFormElement)
  expect(changes).toHaveLength(0)
  expect(screen.getByRole('dialog', { name: uk.tracker.clearTitle })).toBeTruthy()

  // Cancel closes the dialog and forgets what was typed.
  await user.click(dialog.getByRole('button', { name: uk.tracker.clearCancel }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(changes).toHaveLength(0)
  await user.click(screen.getByRole('button', { name: uk.tracker.clearAll }))
  expect((phrase as HTMLInputElement).value).toBe('')

  await user.type(phrase, ' Clear All ')
  expect(confirm.disabled).toBe(false)
  await user.click(confirm)
  expect(changes.at(-1)).toEqual({})
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe(uk.tracker.cleared(2))
  expect(screen.getByText(uk.tracker.empty)).toBeTruthy()
  expect(filter(uk.tracker.all).getAttribute('aria-pressed')).toBe('true')
  expect((screen.getByRole('button', { name: uk.tracker.clearAll }) as HTMLButtonElement).disabled).toBe(true)
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('main')))
})

test('a row that a status change moves out of the filter hands focus on', async () => {
  setup()
  await userEvent.click(filter(uk.statuses.new))
  const select = screen.getByRole('combobox', { name: uk.results.status('Frontend Dev') })
  await userEvent.selectOptions(select, 'new')
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  await userEvent.selectOptions(select, 'interview')
  expect(screen.queryAllByRole('listitem')).toHaveLength(0)
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('main')))
})

test('export files are named and dated by the local day, not the UTC one', async () => {
  const zone = process.env.TZ
  process.env.TZ = 'Europe/Kyiv'
  try {
    // 01:30 on Dec 3 in Kyiv; the job was found and applied to on Dec 2 there, 22:30 UTC on Dec 1.
    vi.useFakeTimers({ now: new Date('2026-12-01T22:30:00Z') })
    const applied = update(addFound({}, [job('https://jobs.dou.ua/a')]), 'https://jobs.dou.ua/a', { status: 'applied' })
    vi.setSystemTime(new Date('2026-12-02T23:30:00Z'))
    const blobs: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(b => `blob:${blobs.push(b as Blob)}`)
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const clicked: HTMLAnchorElement[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this)
    })
    setup(applied)
    fireEvent.click(screen.getByRole('button', { name: uk.tracker.exportCsv }))
    expect(clicked[0].download).toBe('hirememaybe-2026-12-03.csv')
    const row = (await blobs[0].text()).split('\r\n')[1]
    expect(row).toContain(',2026-12-02,2026-12-02,')
  } finally {
    process.env.TZ = zone
  }
})

test('exports JSON and CSV as downloads and revokes the blob URL later', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  const blobs: Blob[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation(b => `blob:${blobs.push(b as Blob)}`)
  const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const clicked: HTMLAnchorElement[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(this)
  })
  setup()

  fireEvent.click(screen.getByRole('button', { name: uk.tracker.exportJson }))
  fireEvent.click(screen.getByRole('button', { name: uk.tracker.exportCsv }))
  expect(clicked.map(a => a.download)).toEqual(['hirememaybe-2026-12-01.json', 'hirememaybe-2026-12-01.csv'])
  expect(clicked.map(a => a.href)).toEqual(['blob:1', 'blob:2'])
  expect(blobs[0].type).toBe('application/json')
  expect(blobs[1].type).toBe('text/csv;charset=utf-8')
  expect(JSON.parse(await blobs[0].text()).jobs).toHaveLength(2)
  expect((await blobs[1].text()).split('\r\n')[0]).toContain(uk.tracker.csvHead.join(','))

  expect(revokeObjectURL).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1000)
  expect(revokeObjectURL.mock.calls).toEqual([['blob:1'], ['blob:2']])
})

const fileInput = () => document.querySelector('input[type=file]') as HTMLInputElement

test('import button opens the file picker', async () => {
  setup()
  const click = vi.spyOn(fileInput(), 'click')
  await userEvent.click(screen.getByRole('button', { name: uk.tracker.importJson }))
  expect(click).toHaveBeenCalledOnce()
})

test('imports a valid file and reports counts', async () => {
  const { changes } = setup()
  const file = new File(
    [
      JSON.stringify({
        jobs: [
          { url: 'https://djinni.co/jobs/777', title: 'Vue Developer', company: 'Imported', status: 'interview' },
          { url: 'javascript:alert(1)', title: 'x', company: 'y' },
        ],
      }),
    ],
    'export.json',
    { type: 'application/json' },
  )
  await userEvent.upload(fileInput(), file)
  expect(await screen.findByText(uk.tracker.imported(1, 0, 1))).toBeTruthy()
  expect(changes.at(-1)!['https://djinni.co/jobs/777'].status).toBe('interview')
  expect(screen.getByRole('link', { name: 'Vue Developer ↗' })).toBeTruthy()
  expect(fileInput().value).toBe('')
})

test('a status changed while the import file is being read is kept', async () => {
  setup()
  let release!: () => void
  const file = new File([], 'export.json')
  const text = JSON.stringify({ jobs: [{ url: 'https://djinni.co/jobs/777', title: 'Vue Developer', company: 'Imported' }] })
  vi.spyOn(file, 'text').mockReturnValue(new Promise(r => (release = () => r(text))))
  fireEvent.change(fileInput(), { target: { files: [file] } })
  await userEvent.selectOptions(screen.getByLabelText(uk.results.status('Frontend Dev')), 'interview')
  release()
  expect(await screen.findByText(uk.tracker.imported(1, 0, 0))).toBeTruthy()
  expect((screen.getByLabelText(uk.results.status('Frontend Dev')) as HTMLSelectElement).value).toBe('interview')
  expect(screen.getByRole('link', { name: 'Vue Developer ↗' })).toBeTruthy()
})

test('import reports counts without a skipped part when nothing was skipped', async () => {
  setup({})
  const file = new File([JSON.stringify({ jobs: [{ url: 'https://djinni.co/jobs/1', title: 'A', company: 'B' }] })], 'e.json')
  await userEvent.upload(fileInput(), file)
  expect(await screen.findByText(uk.tracker.imported(1, 0, 0))).toBeTruthy()
})

test.each([
  ['not JSON', 'not json', uk.tracker.notExport],
  ['JSON without jobs', '{"foo":1}', uk.tracker.noJobsInFile],
])('import rejects %s', async (_, content, text) => {
  const { changes } = setup()
  await userEvent.upload(fileInput(), new File([content], 'x.json'))
  expect(await screen.findByText(text)).toBeTruthy()
  expect(changes).toHaveLength(0)
})

test('import rejects files over 5 MB without reading them', async () => {
  const { changes } = setup()
  const big = new File(['{}'], 'big.json')
  Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 })
  const text = vi.spyOn(big, 'text')
  await userEvent.upload(fileInput(), big)
  expect(await screen.findByText(uk.tracker.fileTooBig)).toBeTruthy()
  expect(text).not.toHaveBeenCalled()
  expect(changes).toHaveLength(0)
})

test('a change event without a file does nothing', () => {
  const { changes } = setup()
  fireEvent.change(fileInput(), { target: { files: [] } })
  expect(changes).toHaveLength(0)
  expect(screen.getByRole('status').textContent).toBe('')
})

test('an unverified job is labelled in the tracker list', () => {
  setup(addFound({}, [job('https://jobs.dou.ua/x', { title: 'Maybe closed', verified: false })]))
  expect(screen.getByText(`· ${uk.results.unverified}`, { exact: false })).toBeTruthy()
})

test('a job without the verified field (saved by an older version) is not labelled', () => {
  const { verified: _, ...legacy } = job('https://jobs.dou.ua/old', { title: 'Old entry' })
  setup(addFound({}, [legacy as Job]))
  expect(screen.queryByText(uk.results.unverified, { exact: false })).toBeNull()
})

test('the tracker row shows the publication date when known', () => {
  setup(addFound({}, [job('https://jobs.dou.ua/x', { title: 'Dated', postedAt: '2026-11-28' })]))
  expect(screen.getByText(/^опубліковано /)).toBeTruthy()
})

test('hidden import input is out of the tab order and named; the visible button opens it', () => {
  setup()
  const input = document.querySelector('input[type=file]') as HTMLInputElement
  expect(input.tabIndex).toBe(-1)
  expect(input.getAttribute('aria-label')).toBe(uk.tracker.importJson)
})

test('a status change keeps the row where it is', async () => {
  setup()
  const titles = () => screen.getAllByRole('listitem').map(row => row.querySelector('a')?.textContent)
  const before = titles()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: uk.results.status(before[1]!.replace(' ↗', '')) }), 'offer')
  expect(titles()).toEqual(before)
})

test('a job without a match score does not claim 0%', () => {
  setup(addFound({}, [job('https://jobs.dou.ua/9', { matchScore: 0 })]))
  expect(screen.queryByText(new RegExp(uk.tracker.match(0)))).toBeNull()
})

function many(n: number) {
  return addFound(
    {},
    Array.from({ length: n }, (_, i) => job(`https://jobs.dou.ua/r${i}`, { title: `Job ${i}` })),
  )
}

test('backup reminder: shows after 20 unsaved jobs; export clears it and saves a JSON file', async () => {
  const blobs: string[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    blobs.push('x')
    return 'blob:x'
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  setup(many(19))
  expect(screen.queryByRole('heading', { name: uk.tracker.backupTitle })).toBeNull()
  cleanup()
  setup(many(20))
  const reminder = screen.getByRole('region', { name: uk.tracker.backupTitle })
  expect(within(reminder).getByText(uk.tracker.backupText(20))).toBeTruthy()
  await userEvent.click(within(reminder).getByRole('button', { name: uk.tracker.backupNow }))
  expect(blobs).toHaveLength(1)
  expect(screen.queryByRole('region', { name: uk.tracker.backupTitle })).toBeNull()
  expect(JSON.parse(localStorage.getItem('hmm:v1:backup')!).exportedAt).not.toBeNull()
})

test('backup reminder: "remind me later" hides it', async () => {
  setup(many(20))
  await userEvent.click(screen.getByRole('button', { name: uk.tracker.backupLater }))
  expect(screen.queryByRole('region', { name: uk.tracker.backupTitle })).toBeNull()
  expect(JSON.parse(localStorage.getItem('hmm:v1:backup')!).snoozedPending).toBe(20)
})

test('the toolbar JSON export counts as a backup; CSV does not', async () => {
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:x')
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  setup(many(20))
  await userEvent.click(screen.getByRole('button', { name: uk.tracker.exportCsv }))
  expect(screen.getByRole('region', { name: uk.tracker.backupTitle })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: uk.tracker.exportJson }))
  expect(screen.queryByRole('region', { name: uk.tracker.backupTitle })).toBeNull()
})

test('a nearly full storage is reported before saving starts to fail', () => {
  const t = many(1)
  const only = Object.values(t)[0]
  t[only.url] = { ...only, matchReason: 'x'.repeat(4_100_000) }
  setup(t)
  expect(screen.getByRole('alert').textContent).toBe(uk.tracker.storageAlmostFull(82))
})

test('restoring a backup into an empty tracker does not ask for another backup', async () => {
  setup({})
  const file = new File([JSON.stringify({ version: 1, jobs: Object.values(many(25)) })], 'backup.json', {
    type: 'application/json',
  })
  fireEvent.change(screen.getByLabelText(uk.tracker.importJson, { selector: 'input' }), { target: { files: [file] } })
  expect(await screen.findByText(uk.tracker.imported(25, 0, 0))).toBeTruthy()
  expect(screen.queryByRole('region', { name: uk.tracker.backupTitle })).toBeNull()
})

test('importing into a tracker that already has jobs leaves the reminder to the counts', async () => {
  setup(many(1))
  const file = new File([JSON.stringify({ version: 1, jobs: Object.values(many(30)).slice(1) })], 'more.json', {
    type: 'application/json',
  })
  fireEvent.change(screen.getByLabelText(uk.tracker.importJson, { selector: 'input' }), { target: { files: [file] } })
  expect(await screen.findByRole('region', { name: uk.tracker.backupTitle })).toBeTruthy()
})

test('a tracked job without a named employer says so', () => {
  setup(addFound({}, [job('https://jobs.dou.ua/9', { company: '' })]))
  const sub = document.querySelector('li[data-url="https://jobs.dou.ua/9"] [class*=sub]') as HTMLElement
  expect(sub.textContent?.startsWith(`${uk.results.noCompany} · jobs.dou.ua`)).toBe(true)
})
