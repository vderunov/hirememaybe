import type { Tracker } from './tracker.ts'

// The tracker lives only in this browser, which can lose it: site-data clearing, Safari's 7-day limit on
// storage of sites you have not used, eviction when the disk is full. A JSON export is the only backup, so
// the tracker reminds the user to make one once enough has changed since the last.

const KEY = 'hmm:v1:backup'
const DAY = 24 * 60 * 60 * 1000
// Remind after this many jobs added or changed since the last export...
export const REMIND_CHANGES = 20
// ...or once the oldest unsaved change is this old.
export const REMIND_AGE = 14 * DAY
// "Remind me later" hides the reminder until this many more changes or this much time.
const SNOOZE_AGE = 7 * DAY

// Browsers cap localStorage at about 5 MB per site, counted in UTF-16 code units, so 5 M characters.
const LIMIT = 5_000_000
export const FULL_WARN = 0.8

export type Backup = { exportedAt: string | null; snoozedAt: string | null; snoozedPending: number }

const empty: Backup = { exportedAt: null, snoozedAt: null, snoozedPending: 0 }
// Normalized, because unsaved() compares dates as ISO strings.
const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null)

export function loadBackup(): Backup {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
    const pending = Number(saved.snoozedPending)
    return {
      exportedAt: iso(saved.exportedAt),
      snoozedAt: iso(saved.snoozedAt),
      snoozedPending: Number.isInteger(pending) && pending > 0 ? pending : 0,
    }
  } catch {
    return empty
  }
}

const save = (backup: Backup) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(backup))
  } catch {
    // A full storage is reported by the tracker save; losing this small record only re-shows a reminder.
  }
  return backup
}

// Jobs added or changed since the last export. Deletions are not counted: they lose nothing.
export const unsaved = (tracker: Tracker, backup: Backup) =>
  Object.values(tracker).filter(j => !backup.exportedAt || j.updatedAt > backup.exportedAt)

export function backupDue(tracker: Tracker, backup: Backup, now = Date.now()) {
  const pending = unsaved(tracker, backup)
  if (pending.length === 0) return false
  const oldest = Math.min(...pending.map(j => Date.parse(j.updatedAt)))
  const due = pending.length >= REMIND_CHANGES || now - oldest >= REMIND_AGE
  if (!due || !backup.snoozedAt) return due
  return pending.length - backup.snoozedPending >= REMIND_CHANGES || now - Date.parse(backup.snoozedAt) >= SNOOZE_AGE
}

export const markExported = (now = new Date()) => save({ ...empty, exportedAt: now.toISOString() })

export const snooze = (tracker: Tracker, backup: Backup, now = new Date()) =>
  save({ ...backup, snoozedAt: now.toISOString(), snoozedPending: unsaved(tracker, backup).length })

// Share of the storage limit the saved tracker takes, 0..1. Other keys are tiny and ignored.
export const storageShare = (tracker: Tracker) => JSON.stringify({ version: 1, jobs: Object.values(tracker) }).length / LIMIT

// Asks the browser not to evict this site's storage. Chrome and Edge decide silently; Firefox asks the
// user, so this runs on a user action (the first saved job). A refusal changes nothing: the reminder stays.
export function keepStorage() {
  const storage = navigator.storage
  if (!storage?.persist) return Promise.resolve()
  return storage
    .persisted()
    .then(already => already || storage.persist())
    .catch(() => {})
}
