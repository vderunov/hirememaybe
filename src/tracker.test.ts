import assert from 'node:assert/strict'
import { afterEach, expect, test, vi } from 'vitest'
import {
  addFound,
  exportCsv,
  exportJson,
  importJobs,
  knownUrls,
  loadTracker,
  markVerified,
  refound,
  remove,
  saveTracker,
  setFit,
  sortJobs,
  update,
} from './tracker.ts'

const job = (url: string) => ({
  url,
  host: new URL(url).hostname,
  title: 'React Dev',
  company: 'Acme',
  location: null,
  remote: null,
  seniority: null,
  salary: null,
  matchScore: 80,
  matchReason: '',
  verified: true,
  postedAt: null,
})

afterEach(() => {
  vi.useRealTimers()
})

test('addFound keeps status and notes of known jobs', () => {
  let t = addFound({}, [job('https://jobs.dou.ua/a')])
  t = update(t, 'https://jobs.dou.ua/a', { status: 'applied', note: 'HR Олена' })
  t = addFound(t, [job('https://jobs.dou.ua/a'), job('https://jobs.dou.ua/b')])
  assert.equal(t['https://jobs.dou.ua/a'].status, 'applied')
  assert.equal(t['https://jobs.dou.ua/a'].note, 'HR Олена')
  assert.equal(t['https://jobs.dou.ua/b'].status, 'new')
})

test('a tracked job found again verified is no longer "not confirmed"; status and note stay', () => {
  let t = addFound({}, [{ ...job('https://jobs.dou.ua/a'), verified: false }])
  t = update(t, 'https://jobs.dou.ua/a', { status: 'saved', note: 'later' })
  const before = t['https://jobs.dou.ua/a']
  t = addFound(t, [{ ...job('https://jobs.dou.ua/a'), title: 'Renamed' }])
  expect(t['https://jobs.dou.ua/a']).toEqual({ ...before, verified: true })
  // Found again but not opened: a verified entry stays verified.
  expect(addFound(t, [{ ...job('https://jobs.dou.ua/a'), verified: false }])['https://jobs.dou.ua/a'].verified).toBe(true)
})

test('a tracked job found again takes the new match; status, note, dates and the rest stay', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-01T10:00:00Z'))
  let t = addFound({}, [{ ...job('https://jobs.dou.ua/a'), matchReason: 'React, як ти хотів.' }])
  t = update(t, 'https://jobs.dou.ua/a', { status: 'applied', note: 'HR Олена' })
  const before = t['https://jobs.dou.ua/a']

  vi.setSystemTime(new Date('2026-12-02T10:00:00Z'))
  t = addFound(t, [{ ...job('https://jobs.dou.ua/a'), title: 'Renamed', matchScore: 45, matchReason: 'Node тут лише частково.' }])
  expect(t['https://jobs.dou.ua/a']).toEqual({ ...before, matchScore: 45, matchReason: 'Node тут лише частково.' })
  expect(before.foundAt).toBe('2026-11-01T10:00:00.000Z')

  // A job saved without a score does not erase the match it had.
  t = addFound(t, [{ ...job('https://jobs.dou.ua/a'), matchScore: 0, matchReason: '' }])
  expect(t['https://jobs.dou.ua/a']).toEqual({ ...before, matchScore: 45, matchReason: 'Node тут лише частково.' })
})

test('a new match does not change how "not confirmed" and "from a file" are cleared', () => {
  const file = JSON.stringify({ jobs: [{ ...job('https://jobs.dou.ua/a'), verified: false, updatedAt: '2026-11-01T10:00:00Z' }] })
  let t = importJobs({}, file).tracker
  expect(t['https://jobs.dou.ua/a']).toMatchObject({ fromFile: true, verified: false, matchScore: 80 })
  // Found here but not opened: on a chosen source now, still may be closed.
  t = addFound(t, [{ ...job('https://jobs.dou.ua/a'), verified: false, matchScore: 60 }])
  expect(t['https://jobs.dou.ua/a']).toMatchObject({ verified: false, matchScore: 60 })
  expect('fromFile' in t['https://jobs.dou.ua/a']).toBe(false)
  t = addFound(t, [{ ...job('https://jobs.dou.ua/a'), matchScore: 70 }])
  expect(t['https://jobs.dou.ua/a']).toMatchObject({ verified: true, matchScore: 70 })
  // The same URL twice in one batch stays one entry.
  expect(Object.keys(addFound(t, [job('https://jobs.dou.ua/a'), job('https://jobs.dou.ua/a')]))).toHaveLength(1)
})

test('markVerified clears "not confirmed" on known jobs and ignores unknown URLs', () => {
  const t = addFound({}, [
    { ...job('https://jobs.dou.ua/a'), verified: false },
    { ...job('https://jobs.dou.ua/b'), verified: false },
  ])
  const next = markVerified(t, ['https://jobs.dou.ua/a', 'https://jobs.dou.ua/gone'])
  expect(next['https://jobs.dou.ua/a'].verified).toBe(true)
  expect(next['https://jobs.dou.ua/b'].verified).toBe(false)
  expect(next['https://jobs.dou.ua/gone']).toBeUndefined()
})

test('appliedAt is set once, on the first "applied"', () => {
  vi.useFakeTimers({ now: new Date('2026-12-01T09:00:00Z') })
  let t = addFound({}, [job('https://jobs.dou.ua/a')])
  vi.setSystemTime(new Date('2026-12-02T09:00:00Z'))
  t = update(t, 'https://jobs.dou.ua/a', { status: 'applied' })
  vi.setSystemTime(new Date('2026-12-03T09:00:00Z'))
  t = update(t, 'https://jobs.dou.ua/a', { status: 'interview' })
  vi.setSystemTime(new Date('2026-12-04T09:00:00Z'))
  t = update(t, 'https://jobs.dou.ua/a', { status: 'applied' })
  expect(t['https://jobs.dou.ua/a'].appliedAt).toBe('2026-12-02T09:00:00.000Z')
  expect(t['https://jobs.dou.ua/a'].updatedAt).toBe('2026-12-04T09:00:00.000Z')
})

test('a job moved straight to interview or offer gets its application date', () => {
  let t = addFound({}, [job('https://jobs.dou.ua/a'), job('https://jobs.dou.ua/b')])
  t = update(t, 'https://jobs.dou.ua/a', { status: 'interview' })
  t = update(t, 'https://jobs.dou.ua/b', { status: 'rejected' })
  assert.ok(t['https://jobs.dou.ua/a'].appliedAt)
  assert.equal(t['https://jobs.dou.ua/b'].appliedAt, null)
})

test('export then import round-trips', () => {
  let t = addFound({}, [job('https://jobs.dou.ua/a'), job('https://djinni.co/jobs/1')])
  t = update(t, 'https://djinni.co/jobs/1', { status: 'offer', note: 'ура' })
  const { tracker, added } = importJobs({}, exportJson(t))
  assert.equal(added, 2)
  // Everything a file brings in is marked as such; the browser's own storage round-trips as is.
  assert.deepEqual(tracker, Object.fromEntries(Object.entries(t).map(([url, j]) => [url, { ...j, fromFile: true }])))
  assert.deepEqual(importJobs({}, exportJson(t), { stored: true }).tracker, t)
})

test('fromFile: a file marks new jobs, keeps the mark of known ones, storage keeps it, a search clears it', () => {
  const found = addFound({}, [job('https://jobs.dou.ua/a')])
  const file = JSON.stringify({
    jobs: [
      { ...job('https://jobs.dou.ua/a'), updatedAt: '2999-01-01T00:00:00.000Z', fromFile: false },
      { ...job('https://evil.example.org/b') },
      { ...job('https://jobs.dou.ua/c'), fromFile: false },
    ],
  })
  const t = importJobs(found, file).tracker
  assert.equal(t['https://jobs.dou.ua/a'].fromFile, undefined)
  assert.equal(t['https://evil.example.org/b'].fromFile, true)
  assert.equal(t['https://jobs.dou.ua/c'].fromFile, true)
  // Saved and loaded again: the marks survive, and storage cannot add one that was not there.
  const reloaded = importJobs({}, JSON.stringify({ jobs: Object.values(t) }), { stored: true }).tracker
  assert.deepEqual(reloaded, t)
  // Found by a search here: the mark goes, verification is kept.
  const searched = addFound(t, [{ ...job('https://jobs.dou.ua/c'), verified: false }])
  assert.equal(searched['https://jobs.dou.ua/c'].fromFile, undefined)
  assert.equal(searched['https://jobs.dou.ua/c'].verified, true)
})

test('import skips invalid entries and sanitizes fields', () => {
  const file = JSON.stringify({
    jobs: [
      { url: 'javascript:alert(1)', title: 'x', company: 'y' },
      { url: 'http://192.168.0.1/', title: 'x', company: 'y' },
      { url: 'https://jobs.dou.ua/ok', title: 'T', company: 'C', status: 'hacked', matchScore: 'NaN', note: 5 },
    ],
  })
  const { tracker, added, skipped } = importJobs({}, file)
  assert.equal(added, 1)
  assert.equal(skipped, 2)
  assert.equal(tracker['https://jobs.dou.ua/ok'].status, 'new')
  assert.equal(tracker['https://jobs.dou.ua/ok'].matchScore, 0)
  assert.equal(tracker['https://jobs.dou.ua/ok'].note, '')
})

test('import keeps the more recently updated copy', () => {
  const t = addFound({}, [job('https://jobs.dou.ua/a')])
  const older = JSON.stringify({
    jobs: [{ ...t['https://jobs.dou.ua/a'], status: 'rejected', updatedAt: '2020-01-01T00:00:00Z' }],
  })
  assert.equal(importJobs(t, older).tracker['https://jobs.dou.ua/a'].status, 'new')
  const soon = new Date(Date.now() + 60_000).toISOString()
  const newer = JSON.stringify({ jobs: [{ ...t['https://jobs.dou.ua/a'], status: 'offer', updatedAt: soon }] })
  assert.equal(importJobs(t, newer).tracker['https://jobs.dou.ua/a'].status, 'offer')
})

test('dates from the future count as missing: no merge win, no job found years ahead', () => {
  vi.useFakeTimers({ now: new Date('2026-12-01T09:00:00Z') })
  const t = update(addFound({}, [job('https://jobs.dou.ua/a')]), 'https://jobs.dou.ua/a', { status: 'offer' })
  const future = '2099-01-01T00:00:00Z'
  const file = JSON.stringify({
    jobs: [
      { ...t['https://jobs.dou.ua/a'], status: 'rejected', updatedAt: future },
      { ...job('https://jobs.dou.ua/b'), status: 'applied', foundAt: future, appliedAt: future, updatedAt: future },
    ],
  })
  const { tracker, added, updated } = importJobs(t, file)
  expect([added, updated]).toEqual([1, 0])
  expect(tracker['https://jobs.dou.ua/a'].status).toBe('offer')
  // The new job gets today instead; an applied job without a usable date takes its last update.
  expect(tracker['https://jobs.dou.ua/b']).toMatchObject({
    foundAt: '2026-12-01T09:00:00.000Z',
    appliedAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
  })
  // The browser's own storage keeps its dates: a future one there means the clock was later set back.
  localStorage.setItem('hmm:v1:tracker', file)
  expect(loadTracker()['https://jobs.dou.ua/a'].updatedAt).toBe('2099-01-01T00:00:00.000Z')
  // A clock a few minutes fast is not the future.
  const fast = JSON.stringify({
    jobs: [{ ...t['https://jobs.dou.ua/a'], status: 'rejected', updatedAt: '2026-12-01T09:05:00Z' }],
  })
  expect(importJobs(t, fast).updated).toBe(1)
})

test('import rejects a file without jobs', () => {
  assert.throws(() => importJobs({}, '{"foo":1}'), { message: 'У файлі немає списку вакансій.' })
  assert.throws(() => importJobs({}, 'not json'), SyntaxError)
})

test('an imported copy without a valid date never replaces a local entry', () => {
  vi.useFakeTimers({ now: new Date('2026-12-01T09:00:00Z') })
  const t = update(addFound({}, [job('https://jobs.dou.ua/a')]), 'https://jobs.dou.ua/a', { status: 'offer' })
  vi.setSystemTime(new Date('2026-12-05T09:00:00Z'))
  for (const updatedAt of [undefined, 'not a date']) {
    const file = JSON.stringify({ jobs: [{ ...t['https://jobs.dou.ua/a'], status: 'rejected', updatedAt }] })
    const result = importJobs(t, file)
    expect(result.updated).toBe(0)
    expect(result.tracker['https://jobs.dou.ua/a'].status).toBe('offer')
  }
})

test('a newer imported copy without a comparison keeps the local one', () => {
  const t = setFit(addFound({}, [job('https://jobs.dou.ua/a')]), 'https://jobs.dou.ua/a', fit)
  const { fit: _, ...bare } = t['https://jobs.dou.ua/a']
  const file = JSON.stringify({ jobs: [{ ...bare, status: 'offer', updatedAt: new Date(Date.now() + 60_000).toISOString() }] })
  const { tracker, updated } = importJobs(t, file)
  expect(updated).toBe(1)
  expect(tracker['https://jobs.dou.ua/a']).toMatchObject({ status: 'offer', fit })
})

test('CSV escapes quotes and neutralizes formulas', () => {
  vi.useFakeTimers({ now: new Date('2026-12-02T10:00:00Z') })
  let t = addFound({}, [{ ...job('https://jobs.dou.ua/a'), title: '=HYPERLINK("http://evil")', company: 'A, "B"' }])
  t = update(t, 'https://jobs.dou.ua/a', { note: '+380 67 000' })
  const csv = exportCsv(t)
  assert.ok(csv.startsWith('﻿'))
  expect(csv.split('\r\n')[1]).toBe(
    `"'=HYPERLINK(""http://evil"")","A, ""B""",https://jobs.dou.ua/a,Нова,,,80,,2026-12-02,,'+380 67 000`,
  )
})

test('remove drops a job', () => {
  const t = addFound({}, [job('https://jobs.dou.ua/a')])
  assert.deepEqual(remove(t, 'https://jobs.dou.ua/a'), {})
})

test('loadTracker: empty, corrupt or invalid storage gives an empty tracker', () => {
  expect(loadTracker()).toEqual({})
  localStorage.setItem('hmm:v1:tracker', '{broken')
  expect(loadTracker()).toEqual({})
  localStorage.setItem('hmm:v1:tracker', '{"jobs":"nope"}')
  expect(loadTracker()).toEqual({})
})

test('saveTracker + loadTracker round trip', () => {
  let t = addFound({}, [job('https://jobs.dou.ua/a')])
  t = update(t, 'https://jobs.dou.ua/a', { status: 'interview', note: 'пт 14:00' })
  saveTracker(t)
  expect(JSON.parse(localStorage.getItem('hmm:v1:tracker')!).version).toBe(1)
  expect(loadTracker()).toEqual(t)
})

test('update on an unknown url changes nothing', () => {
  const t = addFound({}, [job('https://jobs.dou.ua/a')])
  expect(update(t, 'https://jobs.dou.ua/missing', { status: 'offer' })).toBe(t)
})

test('import keeps every field, caps the list and fills missing dates', () => {
  const full = {
    url: 'https://jobs.dou.ua/x',
    title: 'T',
    company: 'C',
    location: 'Київ',
    remote: true,
    seniority: 'senior',
    salary: '$5000',
    matchScore: 77.6,
    matchReason: 'fit',
    status: 'applied',
    note: 'n',
    foundAt: '2026-11-01T00:00:00.000Z',
    appliedAt: 'not a date',
  }
  const { tracker } = importJobs({}, JSON.stringify({ jobs: [full, null, { url: 5 }] }))
  const j = tracker['https://jobs.dou.ua/x']
  expect(j).toMatchObject({
    location: 'Київ',
    remote: true,
    seniority: 'senior',
    salary: '$5000',
    matchScore: 78,
    matchReason: 'fit',
    status: 'applied',
  })
  expect(j.foundAt).toBe('2026-11-01T00:00:00.000Z')
  // Applied but without a valid date: the last update stands in for it.
  expect(j.appliedAt).toBe(j.updatedAt)
  expect(Date.parse(j.updatedAt)).not.toBeNaN()
})

test('CSV: empty fields and statuses as labels', () => {
  const csv = exportCsv(addFound({}, [job('https://jobs.dou.ua/a')]))
  const row = csv.split('\r\n')[1].split(',')
  expect(row[3]).toBe('Нова')
  expect(row[4]).toBe('')
  expect(row[7]).toBe('') // posted
  expect(row[9]).toBe('') // applied
})

test('CSV and import carry the publication date; a bad date is dropped', () => {
  const t = addFound({}, [{ ...job('https://jobs.dou.ua/a'), postedAt: '2026-11-28' }])
  expect(exportCsv(t).split('\r\n')[1].split(',')[7]).toBe('2026-11-28')
  const file = JSON.stringify({
    jobs: [
      { url: 'https://jobs.dou.ua/a', title: 'A', company: 'C', postedAt: '2026-11-28' },
      { url: 'https://jobs.dou.ua/b', title: 'B', company: 'C', postedAt: 'yesterday' },
    ],
  })
  const { tracker } = importJobs({}, file)
  expect(tracker['https://jobs.dou.ua/a'].postedAt).toBe('2026-11-28')
  expect(tracker['https://jobs.dou.ua/b'].postedAt).toBeNull()
})

test('CSV keeps an unknown status id as is', () => {
  const t = addFound({}, [job('https://jobs.dou.ua/a')])
  const odd = { ...t, 'https://jobs.dou.ua/a': { ...t['https://jobs.dou.ua/a'], status: 'archived' as never } }
  expect(exportCsv(odd).split('\r\n')[1].split(',')[3]).toBe('archived')
})

test('saveTracker reports a full storage instead of throwing', () => {
  const t = addFound({}, [job('https://jobs.dou.ua/a')])
  expect(saveTracker(t)).toBe(true)
  const setItem = Storage.prototype.setItem
  Storage.prototype.setItem = () => {
    throw new DOMException('quota', 'QuotaExceededError')
  }
  try {
    expect(saveTracker(t)).toBe(false)
  } finally {
    Storage.prototype.setItem = setItem
  }
})

test('importing a file with null gives the "no jobs" message, not a TypeError', async () => {
  const { uk } = await import('./locales/uk.ts')
  expect(() => importJobs({}, 'null')).toThrow(uk.tracker.noJobsInFile)
})

test('import keeps an explicit verified: false and treats older entries without the field as verified', () => {
  const file = JSON.stringify({
    jobs: [
      { url: 'https://jobs.dou.ua/a', title: 'A', company: 'C', verified: false },
      { url: 'https://jobs.dou.ua/b', title: 'B', company: 'C' },
    ],
  })
  const { tracker } = importJobs({}, file)
  expect(tracker['https://jobs.dou.ua/a'].verified).toBe(false)
  expect(tracker['https://jobs.dou.ua/b'].verified).toBe(true)
})

test('import dates an applied job by its last update, and leaves a new one undated', () => {
  const at = '2026-11-20T09:00:00.000Z'
  const raw = (url: string, status: string) => ({ url, title: 'T', company: 'C', status, updatedAt: at })
  const { tracker } = importJobs(
    {},
    JSON.stringify({ jobs: [raw('https://jobs.dou.ua/a', 'offer'), raw('https://jobs.dou.ua/b', 'new')] }),
  )
  expect(tracker['https://jobs.dou.ua/a'].appliedAt).toBe(at)
  expect(tracker['https://jobs.dou.ua/b'].appliedAt).toBeNull()
})

const fit = {
  checkedAt: '2026-12-01T10:00:00.000Z',
  stamp: 'abc',
  lang: 'uk' as const,
  cost: 0.03,
  summary: 'ok',
  items: [{ requirement: 'React', nice: false, status: 'have' as const, note: '', mine: false }],
}

test('setFit saves a comparison on a tracked job and marks it changed; unknown jobs stay as they are', () => {
  const t = addFound({}, [job('https://jobs.dou.ua/a')])
  t['https://jobs.dou.ua/a'].updatedAt = '2020-01-01T00:00:00.000Z'
  const next = setFit(t, 'https://jobs.dou.ua/a', fit)
  assert.deepEqual(next['https://jobs.dou.ua/a'].fit, fit)
  assert.ok(next['https://jobs.dou.ua/a'].updatedAt > '2020-01-01')
  assert.equal(setFit(t, 'https://jobs.dou.ua/zzz', fit), t)
})

test('a comparison survives export and import; a broken one is dropped', () => {
  const t = setFit(addFound({}, [job('https://jobs.dou.ua/a')]), 'https://jobs.dou.ua/a', fit)
  assert.deepEqual(importJobs({}, exportJson(t)).tracker['https://jobs.dou.ua/a'].fit, fit)
  const broken = JSON.stringify({ jobs: [{ ...job('https://jobs.dou.ua/b'), fit: { items: 'all of them' } }] })
  assert.equal('fit' in importJobs({}, broken).tracker['https://jobs.dou.ua/b'], false)
})

test("knownUrls: checked jobs on the run's sources, newest first; unverified and imported ones stay searchable", () => {
  const at = (url: string, foundAt: string, patch = {}) => ({ [url]: { ...addFound({}, [job(url)])[url], foundAt, ...patch } })
  const tracker = {
    ...at('https://djinni.co/jobs/1', '2026-11-01T00:00:00.000Z'),
    ...at('https://djinni.co/jobs/2', '2026-11-20T00:00:00.000Z', { status: 'rejected' as const }),
    ...at('https://djinni.co/jobs/3', '2026-11-25T00:00:00.000Z', { verified: false }),
    ...at('https://djinni.co/jobs/4', '2026-11-26T00:00:00.000Z', { fromFile: true as const }),
    ...at('https://jobs.dou.ua/v/5', '2026-11-27T00:00:00.000Z'),
  }
  expect(knownUrls(tracker, [{ host: 'djinni.co', url: 'https://djinni.co' }])).toEqual([
    'https://djinni.co/jobs/2',
    'https://djinni.co/jobs/1',
  ])
})

test('a skipped job stays known and keeps its status when a search finds it again', () => {
  const url = 'https://djinni.co/jobs/1'
  const skipped = update(addFound({}, [job(url)]), url, { status: 'skipped' })
  expect(knownUrls(skipped, [{ host: 'djinni.co', url: 'https://djinni.co' }])).toEqual([url])
  expect(addFound(skipped, [job(url)])[url].status).toBe('skipped')
})

test('knownUrls stops at 100', () => {
  const tracker = addFound(
    {},
    Array.from({ length: 120 }, (_, i) => job(`https://djinni.co/jobs/${i}`)),
  )
  expect(knownUrls(tracker, [{ host: 'djinni.co', url: 'https://djinni.co' }])).toHaveLength(100)
})

test('sortJobs: the newest day first, then the best match; CSV and JSON keep that order', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 2, 12))
  let tracker = addFound({}, [job('https://a.com/old-1'), { ...job('https://a.com/old-2'), matchScore: 95 }])
  vi.setSystemTime(new Date(2026, 11, 3, 12, 0, 0))
  tracker = addFound(tracker, [{ ...job('https://a.com/low'), matchScore: 50 }])
  vi.setSystemTime(new Date(2026, 11, 3, 12, 0, 5))
  tracker = addFound(tracker, [
    { ...job('https://a.com/high'), matchScore: 91 },
    { ...job('https://a.com/tie'), matchScore: 50 },
  ])
  const order = ['high', 'tie', 'low', 'old-2', 'old-1'].map(p => `https://a.com/${p}`)
  expect(sortJobs(tracker).map(j => j.url)).toEqual(order)
  expect(
    exportCsv(tracker)
      .split('\r\n')
      .slice(1)
      .map(r => r.split(',')[2]),
  ).toEqual(order)
  expect(JSON.parse(exportJson(tracker)).jobs.map((j: { url: string }) => j.url)).toEqual(order)
})

test('a job found again keeps the date it was tracked with, unless this run confirmed a new one', () => {
  const tracked = { verified: false, postedAt: '2026-11-22' }
  expect(refound(tracked, { verified: false, postedAt: '2026-12-02' })).toEqual({ verified: false, postedAt: '2026-11-22' })
  expect(refound(tracked, { verified: true, postedAt: '2026-11-23' })).toEqual({ verified: true, postedAt: '2026-11-23' })
  // Confirmed now, but with no date: the tracked one stays.
  expect(refound(tracked, { verified: true, postedAt: null })).toEqual({ verified: true, postedAt: '2026-11-22' })
  // Confirmed before: stays confirmed and keeps its date.
  expect(refound({ verified: true, postedAt: '2026-11-22' }, { verified: false, postedAt: '2026-12-02' })).toEqual({
    verified: true,
    postedAt: '2026-11-22',
  })
  // The tracker had no date: the new one fills it.
  expect(refound({ verified: true, postedAt: null }, { verified: false, postedAt: '2026-12-02' }).postedAt).toBe('2026-12-02')

  const t = addFound(addFound({}, [{ ...job('https://jobs.dou.ua/a'), verified: false, postedAt: '2026-11-22' }]), [
    { ...job('https://jobs.dou.ua/a'), verified: false, postedAt: '2026-12-02' },
  ])
  expect(t['https://jobs.dou.ua/a'].postedAt).toBe('2026-11-22')
})
