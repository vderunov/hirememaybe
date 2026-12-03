import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type Backup, backupDue, FULL_WARN, markExported, snooze, storageShare, unsaved } from '../backup.ts'
import { t } from '../i18n.ts'
import { localDay, postedWhen, shortDate } from '../lib/dates.ts'
import { keepRange } from '../lib/text.ts'
import {
  exportCsv,
  exportJson,
  importJobs,
  remove,
  STATUSES,
  type Status,
  sortJobs,
  type Tracked,
  type Tracker,
  update,
} from '../tracker.ts'
import { type FitCheck, FitPanel } from './FitPanel.tsx'
import { Icon } from './Icon.tsx'
import { HOT_MATCH, Sparkler } from './Sparkler.tsx'
import css from './Tracker.module.css'

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const day = (iso: string) => shortDate(iso, t.locale)

// Typed by hand to confirm "Clear all". English in every language: a Latin layout is on every keyboard.
export const CLEAR_PHRASE = 'clear all'

type Patch = Partial<Pick<Tracked, 'status' | 'note'>>

// A row that is deleted or filtered out takes the focus with it: move it to the next row, or to main.
function leave(from: Element) {
  const row = from.closest('li') as HTMLLIElement
  const next = row.nextElementSibling ?? row.previousElementSibling
  requestAnimationFrame(() => (next?.querySelector('select') ?? (document.getElementById('main') as HTMLElement)).focus())
}

export function TrackerView({
  tracker,
  onChange,
  onSearch,
  backup,
  onBackup,
  fitCheck,
}: {
  tracker: Tracker
  fitCheck: FitCheck
  onChange: (update: (current: Tracker) => Tracker) => void
  onSearch: () => void
  backup: Backup
  onBackup: (next: Backup) => void
}) {
  const [filter, setFilterState] = useState<Status | 'all'>('all')
  // updateJob reads the filter here, so a new filter does not hand every row a new callback.
  const filterRef = useRef(filter)
  const setFilter = (next: Status | 'all') => {
    filterRef.current = next
    setFilterState(next)
  }
  // undo: the job just deleted, until the next message. One step back, so a slip of the finger costs nothing.
  const [message, setMessage] = useState<{ text: string; error?: boolean; undo?: Tracked } | null>(null)
  // Read by removeJob, which stays stable: the job is taken from here before it goes.
  // Synced after commit, not during render: a render React throws away must not leave its tracker here.
  const trackerRef = useRef(tracker)
  useLayoutEffect(() => {
    trackerRef.current = tracker
  })
  const fileRef = useRef<HTMLInputElement>(null)
  const clearRef = useRef<HTMLDialogElement>(null)
  const [typed, setTyped] = useState('')
  // Forgiving about case and stray spaces: a phone capitalizes the first letter on its own.
  const canClear = typed.trim().toLowerCase() === CLEAR_PHRASE
  const id = useId()
  const all = sortJobs(tracker)
  const jobs = filter === 'all' ? all : all.filter(j => j.status === filter)
  const stamp = localDay(new Date())
  const share = useMemo(() => storageShare(tracker), [tracker])
  const due = backupDue(tracker, backup)
  // Only a JSON file can be imported back, so only it counts as a backup; CSV is for spreadsheets.
  const backUp = () => {
    download(`hirememaybe-${stamp}.json`, exportJson(tracker), 'application/json')
    onBackup(markExported())
  }

  // Stable, so a status change re-renders only its own (memoized) row, not the whole list.
  const updateJob = useCallback(
    (url: string, patch: Patch, from: Element) => {
      const filter = filterRef.current
      if (patch.status && filter !== 'all' && patch.status !== filter) leave(from)
      onChange(current => update(current, url, patch))
    },
    [onChange],
  )
  const removeJob = useCallback(
    (url: string, from: Element) => {
      const job = trackerRef.current[url]
      leave(from)
      onChange(current => remove(current, url))
      setMessage({ text: t.tracker.removedJob(job.title), undo: job })
    },
    [onChange],
  )
  const undo = message?.undo
  // Back as it was, status, note and comparison included. A job found again meanwhile keeps the newer copy.
  const restore = (job: Tracked) => {
    onChange(current => (current[job.url] ? current : { ...current, [job.url]: job }))
    setMessage(null)
    // The button is gone with the message: focus goes to the page, as after "Clear all".
    document.getElementById('main')?.focus()
  }

  const clearAll = () => {
    if (!canClear) return
    let count = 0
    onChange(current => {
      count = Object.keys(current).length
      return {}
    })
    setFilter('all')
    setMessage({ text: t.tracker.cleared(count) })
    clearRef.current?.close()
    // The dialog hands focus back to "Clear all", which is now disabled.
    requestAnimationFrame(() => document.getElementById('main')?.focus())
  }

  const onImport = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 5 * 1024 * 1024) return setMessage({ text: t.tracker.fileTooBig, error: true })
    try {
      const text = await file.text()
      // Merged into the tracker as it is now, not as it was before the read: a status changed meanwhile stays.
      // App applies the change at once, so the counts and the empty check come from the merge that was saved.
      let r!: ReturnType<typeof importJobs> & { wasEmpty: boolean }
      onChange(current => {
        r = { ...importJobs(current, text), wasEmpty: Object.keys(current).length === 0 }
        return r.tracker
      })
      // A restore into an empty tracker: everything it holds is in that file, so it is already backed up.
      if (r.wasEmpty && r.added > 0) onBackup(markExported())
      setMessage({
        text: t.tracker.imported(r.added, r.updated, r.skipped),
      })
    } catch (error) {
      setMessage({
        text: error instanceof Error && !(error instanceof SyntaxError) ? error.message : t.tracker.notExport,
        error: true,
      })
    }
  }

  return (
    <section className={css.view}>
      <h1>
        {t.tracker.titleStart}
        <em>{t.tracker.titleAccent}</em>
      </h1>

      <fieldset className={css.funnel} aria-label={t.tracker.filterLabel}>
        <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
          <b>{all.length}</b>
          {t.tracker.all}
        </button>
        {STATUSES.map(s => (
          <button key={s.id} type="button" aria-pressed={filter === s.id} data-status={s.id} onClick={() => setFilter(s.id)}>
            <b>{all.filter(j => j.status === s.id).length}</b>
            {s.label}
          </button>
        ))}
      </fieldset>

      <div className={css.toolbar}>
        <p className={message?.error ? css.error : css.ok} role="status">
          {message?.text}
          {undo && (
            <>
              {' '}
              <button
                type="button"
                className={css.undo}
                aria-label={t.tracker.restoreHint(undo.title)}
                onClick={() => restore(undo)}
              >
                {t.tracker.restore}
              </button>
            </>
          )}
        </p>
        <span className="spacer" />
        {all.length > 0 && (
          <span id={`${id}-backup`} className={css.backup}>
            {t.tracker.backupHint}
          </span>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          tabIndex={-1}
          aria-label={t.tracker.importJson}
          onChange={e => {
            onImport(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <button type="button" className="ghost" onClick={() => fileRef.current?.click()}>
          {t.tracker.importJson}
        </button>
        <button type="button" className="ghost" disabled={!all.length} aria-describedby={`${id}-backup`} onClick={backUp}>
          {t.tracker.exportJson}
        </button>
        <button
          type="button"
          className="ghost"
          disabled={!all.length}
          onClick={() => download(`hirememaybe-${stamp}.csv`, exportCsv(tracker), 'text/csv;charset=utf-8')}
        >
          {t.tracker.exportCsv}
        </button>
        <button type="button" className="ghost" disabled={!all.length} onClick={() => clearRef.current?.showModal()}>
          {t.tracker.clearAll}
        </button>
      </div>

      <dialog ref={clearRef} className={css.clear} aria-labelledby={`${id}-clear-title`} onClose={() => setTyped('')}>
        <form
          onSubmit={e => {
            e.preventDefault()
            clearAll()
          }}
        >
          <h2 id={`${id}-clear-title`}>{t.tracker.clearTitle}</h2>
          <p>{t.tracker.clearText(all.length)}</p>
          <label htmlFor={`${id}-clear-phrase`}>
            {t.tracker.clearType} <code>{CLEAR_PHRASE}</code>
          </label>
          <input
            id={`${id}-clear-phrase`}
            value={typed}
            onChange={e => setTyped(e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <div>
            <button type="button" className="ghost" onClick={() => clearRef.current?.close()}>
              {t.tracker.clearCancel}
            </button>
            <button type="submit" className={css.destroy} disabled={!canClear}>
              {t.tracker.clearConfirm}
            </button>
          </div>
        </form>
      </dialog>

      {share >= FULL_WARN && (
        <p className={css.full} role="alert">
          {t.tracker.storageAlmostFull(Math.round(share * 100))}
        </p>
      )}
      {due && (
        <section className={css.remind} aria-labelledby={`${id}-backup-title`}>
          <div>
            <h2 id={`${id}-backup-title`}>{t.tracker.backupTitle}</h2>
            <p>{t.tracker.backupText(unsaved(tracker, backup).length)}</p>
          </div>
          <button type="button" className={css.primary} onClick={backUp}>
            {t.tracker.backupNow}
          </button>
          <button type="button" className="ghost" onClick={() => onBackup(snooze(tracker, backup))}>
            {t.tracker.backupLater}
          </button>
        </section>
      )}

      {all.length === 0 ? (
        <div className={css.empty}>
          <p>{t.tracker.empty}</p>
          <button type="button" className={css.primary} onClick={onSearch}>
            {t.tracker.toSearch}
          </button>
        </div>
      ) : jobs.length === 0 ? (
        <p className={css.none}>{t.tracker.none}</p>
      ) : (
        <ul className={css.list}>
          {jobs.map(j => (
            <Row key={j.url} job={j} fitCheck={fitCheck} onUpdate={updateJob} onRemove={removeJob} />
          ))}
        </ul>
      )}
      {jobs.length > 0 && <p className={css.count}>{t.tracker.count(jobs.length)}</p>}
    </section>
  )
}

const Row = memo(function Row({
  job,
  fitCheck,
  onUpdate,
  onRemove,
}: {
  job: Tracked
  fitCheck: FitCheck
  onUpdate: (url: string, patch: Patch, from: Element) => void
  onRemove: (url: string, from: Element) => void
}) {
  const [noteOpen, setNoteOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)

  return (
    <li className={css.row} data-status={job.status} data-url={job.url}>
      <div className={css.main}>
        <a href={job.url} target="_blank" rel="noopener noreferrer" className={css.title}>
          {job.title}
          <span aria-hidden="true"> ↗</span>
        </a>
        <div className={css.sub}>
          {job.company || t.results.noCompany} · {job.host.replace(/^www\./, '')}
          {job.salary && <> · {keepRange(job.salary)}</>}
          {job.matchScore > 0 && ' · '}
          {job.matchScore >= HOT_MATCH ? (
            <span className={css.hot}>
              {t.tracker.match(job.matchScore)}
              <Sparkler />
            </span>
          ) : (
            job.matchScore > 0 && t.tracker.match(job.matchScore)
          )}
          {job.verified === false && <span className={css.unverified}> · {t.results.unverified}</span>}
        </div>
        {job.note && !noteOpen && <p className={css.noteText}>{job.note}</p>}
        {noteOpen && (
          <textarea
            className={css.note}
            // biome-ignore lint/a11y/noAutofocus: the field opens on the user's own click, so focus goes where they asked
            autoFocus
            aria-label={`${t.tracker.note}: ${job.title}`}
            rows={3}
            maxLength={2000}
            defaultValue={job.note}
            placeholder={t.tracker.notePlaceholder}
            onBlur={e => {
              // Trimmed as an imported note is: Enter at the end of a note is not part of it.
              const note = e.target.value.trim()
              if (note !== job.note) onUpdate(job.url, { note }, e.target)
              setNoteOpen(false)
            }}
          />
        )}
      </div>
      <div className={css.dates}>
        {/* Icon + short date on screen; the full label ("posted …") for screen readers and on hover. */}
        {job.postedAt && (
          <Dated
            icon="clock"
            label={t.tracker.posted(postedWhen(job.postedAt, t.locale))}
            short={postedWhen(job.postedAt, t.locale)}
          />
        )}
        <Dated icon="search" label={t.tracker.found(day(job.foundAt))} short={day(job.foundAt)} />
        {job.appliedAt && <Dated icon="send" label={t.tracker.applied(day(job.appliedAt))} short={day(job.appliedAt)} />}
      </div>
      <div className={css.actions}>
        <select
          value={job.status}
          onChange={e => onUpdate(job.url, { status: e.target.value as Status }, e.target)}
          aria-label={t.results.status(job.title)}
          data-status={job.status}
        >
          {STATUSES.map(s => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <button type="button" className={`ghost ${css.noteBtn}`} aria-expanded={noteOpen} onClick={() => setNoteOpen(o => !o)}>
          {job.note ? t.tracker.note : t.tracker.addNote}
          <span className="sr-only">: {job.title}</span>
        </button>
        <button
          type="button"
          className={`ghost ${confirming ? css.danger : ''}`}
          aria-label={confirming ? undefined : t.tracker.delete(job.title)}
          onClick={e => (confirming ? onRemove(job.url, e.currentTarget) : setConfirming(true))}
          onBlur={() => setConfirming(false)}
        >
          {confirming ? (
            <span className={css.sure}>
              {t.tracker.sure} <span className="sr-only">{t.tracker.sureHint(job.title)}</span>
            </span>
          ) : (
            '✕'
          )}
        </button>
      </div>
      <div className={css.fit}>
        <FitPanel job={job} fit={job.fit} check={fitCheck} compact />
      </div>
    </li>
  )
})

function Dated({ icon, label, short }: { icon: 'clock' | 'search' | 'send'; label: string; short: string }) {
  return (
    <span title={label}>
      <Icon name={icon} /> <span aria-hidden="true">{short}</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}
