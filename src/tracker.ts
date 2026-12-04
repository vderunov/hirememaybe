import type { Job } from './agent/search.ts'
import { type Fit, sanitizeFit } from './fit.ts'
import { t } from './i18n.ts'
import { localDay } from './lib/dates.ts'
import { sanitizeJob } from './lib/validate.ts'
import { onTarget } from './sources.ts'

export const STATUSES = [
  { id: 'new', label: t.statuses.new },
  { id: 'saved', label: t.statuses.saved },
  { id: 'applied', label: t.statuses.applied },
  { id: 'interview', label: t.statuses.interview },
  { id: 'offer', label: t.statuses.offer },
  { id: 'rejected', label: t.statuses.rejected },
  // The user looked and passed: stays tracked, so a later search does not bring it back as new.
  { id: 'skipped', label: t.statuses.skipped },
] as const

export type Status = (typeof STATUSES)[number]['id']

// Statuses that mean the user has applied: reaching one records the application date.
const APPLIED: Status[] = ['applied', 'interview', 'offer']

export type Tracked = Job & {
  status: Status
  note: string
  foundAt: string
  appliedAt: string | null
  updatedAt: string
  fit?: Fit
  // Came from an imported file, not from a search here: its site may not be one the user chose.
  fromFile?: true
}

export type Tracker = Record<string, Tracked>

const KEY = 'hmm:v1:tracker'
const now = () => new Date().toISOString()

export function loadTracker(): Tracker {
  try {
    return importJobs({}, localStorage.getItem(KEY) ?? '{"jobs":[]}', { stored: true }).tracker
  } catch {
    return {}
  }
}

// Returns false when the browser refuses to store more (quota), so the UI can say so instead of crashing.
export function saveTracker(tracker: Tracker) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: 1, jobs: Object.values(tracker) }))
    return true
  } catch {
    return false
  }
}

// New jobs start as "new"; jobs already tracked keep the user's status and notes.
// A tracked job the agent opened again is no longer "not confirmed", and one from a file that a search here
// found too is on a chosen source. Its match is the latest search's: the request may have changed since.
export function addFound(tracker: Tracker, jobs: Job[]) {
  const next = { ...tracker }
  for (const job of jobs) {
    const known = next[job.url]
    if (!known) next[job.url] = { ...job, status: 'new', note: '', foundAt: now(), appliedAt: null, updatedAt: now() }
    else {
      const { fromFile: _, ...rest } = known
      // 0 means the model gave no score: the earlier match stays.
      const match = job.matchScore ? { matchScore: job.matchScore, matchReason: job.matchReason } : {}
      next[job.url] = { ...rest, ...match, ...refound(known, job) }
    }
  }
  return next
}

// A tracked job found again: what the tracker and the search results both show for it. It stays confirmed once
// confirmed, and keeps the date it was saved with: a later run may give another one (seen: a vacancy published
// on 22 November came back as "yesterday"). Only a date this run confirmed, or one the tracker lacks, replaces it.
export function refound(known: Pick<Job, 'verified' | 'postedAt'>, job: Pick<Job, 'verified' | 'postedAt'>) {
  const takeNew = !known.postedAt || (job.verified && !known.verified && job.postedAt)
  return { verified: known.verified || job.verified, postedAt: takeNew ? job.postedAt : known.postedAt }
}

// What the next search should not study again: tracked jobs on the sources it covers, the newest 100.
// A job that may be closed or that came from a file is left out, so finding it again still verifies it.
export const knownUrls = (tracker: Tracker, targets: Parameters<typeof onTarget>[0]) =>
  Object.values(tracker)
    .filter(job => job.verified && !job.fromFile && onTarget(targets, job.url))
    .sort((a, b) => b.foundAt.localeCompare(a.foundAt))
    .slice(0, 100)
    .map(job => job.url)

// Jobs the agent saved first and opened later in the same run: no longer "not confirmed".
export function markVerified(tracker: Tracker, urls: string[]) {
  const next = { ...tracker }
  for (const url of urls) if (next[url]) next[url] = { ...next[url], verified: true }
  return next
}

export function update(tracker: Tracker, url: string, patch: Partial<Pick<Tracked, 'status' | 'note'>>) {
  const job = tracker[url]
  if (!job) return tracker
  const appliedAt = patch.status && APPLIED.includes(patch.status) && !job.appliedAt ? now() : job.appliedAt
  return { ...tracker, [url]: { ...job, ...patch, appliedAt, updatedAt: now() } }
}

// Counts as a change: a comparison costs money, so it should reach the next backup.
export function setFit(tracker: Tracker, url: string, fit: Fit) {
  const job = tracker[url]
  return job ? { ...tracker, [url]: { ...job, fit, updatedAt: now() } } : tracker
}

export function remove(tracker: Tracker, url: string) {
  const { [url]: _, ...rest } = tracker
  return rest
}

// The order of the list and of both exports: the day a job was found, newest first, then the best match.
// Within one run jobs arrive in batches a few seconds apart, so the exact time would order them by source instead.
// Not by updatedAt: a row must stay where it is when its status or note changes.
export const sortJobs = (tracker: Tracker) =>
  Object.values(tracker).sort(
    (a, b) =>
      localDay(b.foundAt).localeCompare(localDay(a.foundAt)) || b.matchScore - a.matchScore || b.foundAt.localeCompare(a.foundAt),
  )

export const exportJson = (tracker: Tracker) =>
  JSON.stringify({ app: 'hire me, maybe', version: 1, jobs: sortJobs(tracker) }, null, 2)

// latest: dates after it count as missing.
const date = (v: unknown, latest: number) => {
  const ms = typeof v === 'string' ? Date.parse(v) : Number.NaN
  return Number.isNaN(ms) || ms > latest ? null : new Date(ms).toISOString()
}

// The file may come from anywhere: validate every field the same way we validate agent output.
// On conflict the more recently updated copy wins; a copy without a valid date is the oldest.
// stored: this browser's own saved tracker, whose fromFile marks are kept; a file marks every job it adds.
export function importJobs(tracker: Tracker, text: string, { stored = false } = {}) {
  const data = JSON.parse(text) as { jobs?: unknown } | null
  if (!data || !Array.isArray(data.jobs)) throw new Error(t.tracker.noJobsInFile)
  // A file dated in the future (a wrong clock, a hand-made file) would win every later merge and show a job
  // found years ahead, so such dates count as missing; ten minutes of slack for a clock that runs a little fast.
  // This browser's own storage keeps its dates: a future one there only means the clock was later set back.
  const latest = stored ? Infinity : Date.now() + 10 * 60 * 1000
  const next = { ...tracker }
  let added = 0
  let updated = 0
  let skipped = 0
  for (const raw of data.jobs.slice(0, 5000) as Record<string, unknown>[]) {
    const found = sanitizeJob(raw)
    if (!found) {
      skipped++
      continue
    }
    const status = STATUSES.find(s => s.id === raw.status)?.id ?? 'new'
    const stamped = date(raw.updatedAt, latest)
    const updatedAt = stamped ?? now()
    const existing = next[found.url]
    // A comparison costs money: a copy that comes without one keeps the local one.
    const fit = sanitizeFit(raw.fit) ?? existing?.fit
    // Same URL as a job found here: same site, so the newer copy does not make it less trusted.
    const fromFile = stored ? raw.fromFile === true : existing ? existing.fromFile === true : true
    const job: Tracked = {
      ...found,
      // Entries saved before this field existed were not flagged; only an explicit false is.
      verified: raw.verified !== false,
      status,
      note: typeof raw.note === 'string' ? raw.note.trim().slice(0, 2000) : '',
      foundAt: date(raw.foundAt, latest) ?? now(),
      // An applied job without a date (a hand-made file) takes its last update as the best guess.
      appliedAt: date(raw.appliedAt, latest) ?? (APPLIED.includes(status) ? updatedAt : null),
      updatedAt,
      ...(fit && { fit }),
      ...(fromFile && { fromFile: true as const }),
    }
    if (!existing) added++
    else if (stamped && existing.updatedAt < stamped) updated++
    else continue
    next[job.url] = job
  }
  return { tracker: next, added, updated, skipped }
}

// A cell starting with = + - @ would run as a formula in Excel/Sheets; prefix it with a quote.
const cell = (v: unknown) => {
  let s = v == null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function exportCsv(tracker: Tracker) {
  const rows = sortJobs(tracker).map(j => [
    j.title,
    j.company,
    j.url,
    STATUSES.find(s => s.id === j.status)?.label ?? j.status,
    j.salary,
    j.location,
    j.matchScore,
    j.postedAt,
    localDay(j.foundAt),
    j.appliedAt && localDay(j.appliedAt),
    j.note,
  ])
  // BOM so Excel opens UTF-8 Cyrillic correctly.
  return `﻿${[t.tracker.csvHead, ...rows].map(r => r.map(cell).join(',')).join('\r\n')}`
}
