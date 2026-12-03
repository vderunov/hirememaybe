import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Job } from '../agent/search.ts'
import { LIMITS, type Profile } from '../criteria.ts'
import { FIT_STATUSES, type Fit, profileStamp } from '../fit.ts'
import { lang, t } from '../i18n.ts'
import { approx, formatUsd } from '../lib/cost.ts'
import { shortDate } from '../lib/dates.ts'
import { keepRange } from '../lib/text.ts'
import css from './Fit.module.css'
import { Icon } from './Icon.tsx'

// What a panel needs from the app: one object, stable across renders, so memoized cards and rows stay put.
export type FitCheck = {
  profile: Profile | null
  ready: boolean // an API key is set
  cost: string // rough price of one comparison on the chosen model
  run: (job: Job, profile: Profile, signal: AbortSignal) => Promise<{ ok: true } | { ok: false; message: string }>
  // Takes the user to the card that unblocks a comparison.
  goTo: (step: 'key' | 'criteria') => void
  // "I have this" on a new item, or taking it back: updates the profile and this comparison.
  confirm: (job: Job, fit: Fit, profile: Profile, requirement: string, mine: boolean) => void
}

type Actions = { full: boolean; onMine: (requirement: string, mine: boolean) => void } | null

const ICONS = { have: 'check', related: 'related', new: 'plus' } as const

const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

// "My experience & this job": opens under a job card or a tracker row, so the user sees what they
// already bring before opening the vacancy. Strengths come first; what is new is listed calmly and never counted.
// compact: a quiet text toggle for the tracker, where every row has one.
// narrow: a search result card, a column a third of the page wide; long groups start folded there.
export function FitPanel({
  job,
  fit,
  check,
  compact = false,
  narrow = false,
}: {
  job: Job
  fit: Fit | undefined
  check: FitCheck
  compact?: boolean
  narrow?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [announce, setAnnounce] = useState('')
  const controller = useRef<AbortController | null>(null)
  const panel = useRef<HTMLElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const wasBusy = useRef(false)
  const id = useId()
  const stamp = useMemo(() => check.profile && profileStamp(check.profile), [check.profile])

  useEffect(() => () => controller.current?.abort(), [])
  // The button that started a run disappears with it, and so does Cancel when the run ends:
  // keep the keyboard focus on what replaces them instead of letting it fall to the page.
  useEffect(() => {
    if (busy) cancel.current?.focus()
    else if (wasBusy.current) panel.current?.focus()
    wasBusy.current = busy
  }, [busy])

  const start = async (profile: Profile) => {
    const current = new AbortController()
    controller.current = current
    setBusy(true)
    setError('')
    setAnnounce(t.fit.checking)
    // run reports its own failures, but anything it throws must still end the run, or the panel stays busy.
    let result: Awaited<ReturnType<FitCheck['run']>>
    try {
      result = await check.run(job, profile, current.signal)
    } catch {
      result = { ok: false, message: t.moduleFailed }
    } finally {
      controller.current = null
      setBusy(false)
    }
    // A cancel is the user's own choice, not an error to show.
    if (result.ok) setAnnounce(t.fit.done)
    else if (current.signal.aborted) setAnnounce(t.fit.stopped)
    else {
      setAnnounce('')
      setError(result.message)
    }
  }

  // A button when the comparison can run, otherwise a link to the one thing missing.
  const runButton = (label: string, quiet = false) =>
    !check.profile ? (
      <button type="button" className={css.link} onClick={() => check.goTo('criteria')}>
        {t.fit.needProfile} →
      </button>
    ) : !check.ready ? (
      <button type="button" className={css.link} onClick={() => check.goTo('key')}>
        {t.fit.needKey} →
      </button>
    ) : (
      <button type="button" className={quiet ? css.rerun : css.run} onClick={() => start(check.profile as Profile)}>
        {label}
        <span className={css.cost}>{t.fit.cost(approx(keepRange(check.cost)))}</span>
      </button>
    )

  const profile = check.profile
  const actions: Actions =
    fit && profile
      ? {
          full: profile.highlights.length >= LIMITS.highlights,
          onMine: (requirement, mine) => {
            check.confirm(job, fit, profile, requirement, mine)
            setAnnounce(mine ? t.fit.added(requirement) : t.fit.removed(requirement))
            // The pressed button moves to another group: keep the focus in the panel, and the page where it is.
            panel.current?.focus({ preventScroll: true })
          },
        }
      : null

  const outdated = !fit ? '' : stamp && fit.stamp !== stamp ? t.fit.stale : fit.lang && fit.lang !== lang ? t.fit.otherLang : ''

  return (
    <div className={css.fit}>
      <button
        type="button"
        className={compact ? css.compact : css.toggle}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => setOpen(o => !o)}
      >
        {t.fit.toggle}
        <span className="sr-only">: {job.title}</span>
      </button>
      {open && (
        <section
          ref={panel}
          id={`${id}-panel`}
          className={css.panel}
          aria-label={`${t.fit.toggle}: ${job.title}`}
          tabIndex={-1}
          data-fit=""
          data-result={fit && !busy ? '' : undefined}
        >
          <p className="sr-only" role="status">
            {announce}
          </p>
          {busy ? (
            <div className={css.busy}>
              <p aria-hidden="true">
                {t.fit.checking} <Elapsed />
              </p>
              <p className={css.hint}>{t.fit.usually}</p>
              <button ref={cancel} type="button" className="ghost" onClick={() => controller.current?.abort()}>
                {t.fit.cancel}
              </button>
            </div>
          ) : fit ? (
            <>
              {outdated && (
                <div className={css.outdated}>
                  <p>{outdated}</p>
                  {runButton(t.fit.refresh, true)}
                </div>
              )}
              <Result fit={fit} id={id} actions={actions} narrow={narrow} />
            </>
          ) : (
            <>
              <p className={css.intro}>{t.fit.intro}</p>
              {runButton(t.fit.run)}
            </>
          )}
          {!busy && profile?.highlights.length === 0 && <p className={css.hint}>{t.fit.tip}</p>}
          {error && !busy && (
            <p className={css.error} role="alert">
              {error}
            </p>
          )}
          {fit && !busy && (
            <div className={css.foot}>
              <span>
                {t.fit.checked(shortDate(fit.checkedAt, t.locale))}
                {fit.cost > 0 && ` · ${approx(formatUsd(fit.cost))}`}
                {/* A current comparison can be made again (a result that did not convince, a better prompt);
                    an outdated one already offers its update at the top. */}
                {!outdated && profile && check.ready && (
                  <>
                    {' · '}
                    <button type="button" className={css.again} onClick={() => start(profile)}>
                      {t.fit.again}
                      <span className="sr-only">: {job.title}</span>
                    </button>{' '}
                    ({t.fit.cost(approx(keepRange(check.cost)))})
                  </>
                )}
              </span>
              <a className={css.open} href={job.url} target="_blank" rel="noopener noreferrer">
                {t.fit.open}
                <span className="sr-only">: {job.title}</span>
              </a>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

// Seconds since the run started: the wait is long enough that a moving number helps. Not announced.
function Elapsed() {
  const [startedAt] = useState(Date.now)
  const [now, setNow] = useState(startedAt)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span className={css.clock}>{clock(now - startedAt)}</span>
}

// In a narrow card a group of more than this many items shows the first few and a toggle for the rest.
const FOLDED = 4

function Result({ fit, id, actions, narrow }: { fit: Fit; id: string; actions: Actions; narrow: boolean }) {
  const [unfolded, setUnfolded] = useState<string[]>([])
  const have = fit.items.filter(i => i.status === 'have').length
  return (
    <>
      {have > 0 && (
        <p className={css.headline}>
          {t.fit.headlineBefore}
          <em>{have}</em>
          {t.fit.headlineAfter(have)}
        </p>
      )}
      {fit.summary && <p className={css.summary}>{fit.summary}</p>}
      {FIT_STATUSES.map(status => {
        const all = fit.items.filter(i => i.status === status)
        if (all.length === 0) return null
        const foldable = narrow && all.length > FOLDED
        const open = !foldable || unfolded.includes(status)
        const items = open ? all : all.slice(0, FOLDED)
        return (
          <div key={status} className={css.group} data-status={status}>
            <p id={`${id}-${status}`} className={css.groupTitle}>
              <Icon name={ICONS[status]} /> {t.fit.groups[status]}
            </p>
            <ul aria-labelledby={`${id}-${status}`}>
              {items.map(item => {
                const action = item.mine ? t.fit.undo : status === 'new' && !actions?.full ? t.fit.mine : ''
                const note = item.mine ? t.fit.mineNote : item.note
                return (
                  <li key={item.requirement}>
                    <Icon name={ICONS[status]} />
                    <div>
                      {/* One flex line, so a badge that wraps starts at the left edge, not indented. */}
                      <span className={css.head}>
                        <span className={css.req}>{item.requirement}</span>
                        {item.nice && <span className={css.nice}>{t.fit.nice}</span>}
                      </span>
                      {note && <p className={css.note}>{note}</p>}
                    </div>
                    {actions && action && (
                      <button type="button" className={css.mine} onClick={() => actions.onMine(item.requirement, !item.mine)}>
                        {action}
                        <span className="sr-only">: {item.requirement}</span>
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
            {foldable && (
              <button
                type="button"
                className={css.more}
                aria-expanded={open}
                onClick={() => setUnfolded(u => (open ? u.filter(s => s !== status) : [...u, status]))}
              >
                {open ? t.fit.less : t.fit.more(all.length - FOLDED)}
              </button>
            )}
            {status === 'new' && actions?.full && <p className={css.hint}>{t.fit.factsFull(LIMITS.highlights)}</p>}
          </div>
        )
      })}
      <p className={css.reassure}>{t.fit.reassure}</p>
    </>
  )
}
