import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  backupDue,
  FULL_WARN,
  keepStorage,
  loadBackup,
  markExported,
  REMIND_AGE,
  REMIND_CHANGES,
  snooze,
  storageShare,
  unsaved,
} from './backup.ts'
import type { Tracked, Tracker } from './tracker.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const NOW = Date.parse('2026-12-01T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const at = (ms: number) => new Date(ms).toISOString()

function tracker(count: number, updatedAt = at(NOW)): Tracker {
  const jobs: Tracker = {}
  for (let i = 0; i < count; i++) {
    const url = `https://djinni.co/jobs/${i}/`
    jobs[url] = {
      url,
      host: 'djinni.co',
      title: `Dev ${i}`,
      company: 'Acme',
      location: null,
      remote: null,
      seniority: null,
      salary: null,
      postedAt: null,
      matchScore: 50,
      matchReason: '',
      verified: true,
      status: 'new',
      note: '',
      foundAt: updatedAt,
      appliedAt: null,
      updatedAt,
    } satisfies Tracked
  }
  return jobs
}

describe('loadBackup', () => {
  test('defaults, and rebuilds every field from untrusted storage', () => {
    expect(loadBackup()).toEqual({ exportedAt: null, snoozedAt: null, snoozedPending: 0 })
    localStorage.setItem('hmm:v1:backup', JSON.stringify({ exportedAt: 'soon', snoozedAt: at(NOW), snoozedPending: -3 }))
    expect(loadBackup()).toEqual({ exportedAt: null, snoozedAt: at(NOW), snoozedPending: 0 })
    localStorage.setItem('hmm:v1:backup', JSON.stringify({ snoozedPending: 7 }))
    expect(loadBackup().snoozedPending).toBe(7)
    localStorage.setItem('hmm:v1:backup', 'null')
    expect(loadBackup().exportedAt).toBeNull()
  })

  test('corrupt storage falls back to the defaults', () => {
    localStorage.setItem('hmm:v1:backup', '{oops')
    expect(loadBackup()).toEqual({ exportedAt: null, snoozedAt: null, snoozedPending: 0 })
  })
})

describe('backupDue', () => {
  const never = { exportedAt: null, snoozedAt: null, snoozedPending: 0 }

  test('nothing unsaved: no reminder', () => {
    expect(backupDue({}, never, NOW)).toBe(false)
  })

  test(`${REMIND_CHANGES} unsaved jobs remind at once; fewer wait for age`, () => {
    expect(backupDue(tracker(REMIND_CHANGES - 1), never, NOW)).toBe(false)
    expect(backupDue(tracker(REMIND_CHANGES), never, NOW)).toBe(true)
    expect(backupDue(tracker(1, at(NOW - REMIND_AGE)), never, NOW)).toBe(true)
  })

  test('only jobs changed after the last export count', () => {
    const exported = { ...never, exportedAt: at(NOW - DAY) }
    const jobs = { ...tracker(REMIND_CHANGES, at(NOW - 2 * DAY)) }
    expect(unsaved(jobs, exported)).toHaveLength(0)
    expect(backupDue(jobs, exported, NOW)).toBe(false)
    const newer = tracker(1, at(NOW))
    expect(
      unsaved({ ...jobs, ...{ 'https://x.co/1': { ...Object.values(newer)[0], url: 'https://x.co/1' } } }, exported),
    ).toHaveLength(1)
  })

  test('"remind me later" hides it until 20 more changes or a week', () => {
    const jobs = tracker(REMIND_CHANGES)
    const snoozed = snooze(jobs, never, new Date(NOW))
    expect(loadBackup()).toEqual(snoozed)
    expect(snoozed.snoozedPending).toBe(REMIND_CHANGES)
    expect(backupDue(jobs, snoozed, NOW + DAY)).toBe(false)
    expect(backupDue(tracker(2 * REMIND_CHANGES), snoozed, NOW + DAY)).toBe(true)
    expect(backupDue(jobs, snoozed, NOW + 7 * DAY)).toBe(true)
  })

  test('exporting clears the reminder and the snooze', () => {
    const jobs = tracker(REMIND_CHANGES, at(NOW - DAY))
    const exported = markExported(new Date(NOW))
    expect(exported).toEqual({ exportedAt: at(NOW), snoozedAt: null, snoozedPending: 0 })
    expect(loadBackup()).toEqual(exported)
    expect(backupDue(jobs, exported, NOW)).toBe(false)
    expect(markExported().exportedAt).not.toBeNull()
  })

  test('a storage that refuses the record does not throw', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    expect(markExported(new Date(NOW)).exportedAt).toBe(at(NOW))
  })
})

test('storageShare grows with the tracker and crosses the warning near the limit', () => {
  expect(storageShare({})).toBeLessThan(0.001)
  const big = tracker(1)
  const job = Object.values(big)[0]
  big[job.url] = { ...job, matchReason: 'x'.repeat(4_100_000) }
  expect(storageShare(big)).toBeGreaterThanOrEqual(FULL_WARN)
})

describe('keepStorage', () => {
  test('without the Storage API it does nothing', () => {
    vi.stubGlobal('navigator', {})
    expect(() => keepStorage()).not.toThrow()
  })

  test('asks for persistence only when not already granted, and ignores failures', async () => {
    const persist = vi.fn(async () => true)
    vi.stubGlobal('navigator', { storage: { persisted: async () => true, persist } })
    keepStorage()
    await Promise.resolve()
    await Promise.resolve()
    expect(persist).not.toHaveBeenCalled()

    vi.stubGlobal('navigator', { storage: { persisted: async () => false, persist } })
    keepStorage()
    await vi.waitFor(() => expect(persist).toHaveBeenCalledOnce())

    const failing = vi.fn(async () => Promise.reject(new Error('denied')))
    vi.stubGlobal('navigator', { storage: { persisted: failing, persist } })
    expect(() => keepStorage()).not.toThrow()
    await vi.waitFor(() => expect(failing).toHaveBeenCalled())
  })
})
