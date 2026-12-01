import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Job } from '../agent/search.ts'
import type { Profile } from '../criteria.ts'
import { FIT_STATUSES, type Fit, profileStamp } from '../fit.ts'
import { t } from '../i18n.ts'
import { formatUsd } from '../lib/cost.ts'
import { shortDate } from '../lib/dates.ts'
import css from './Fit.module.css'
import { Icon } from './Icon.tsx'

// What a panel needs from the app: one object, stable across renders, so memoized cards and rows stay put.
export type FitCheck = {
  profile: Profile | null
  ready: boolean // an API key is set
  cost: string // rough price of one comparison on the chosen model
  run: (job: Job, profile: Profile, signal: AbortSignal) => Promise<{ ok: true } | { ok: false; message: string }>
}

const ICONS = { have: 'check', related: 'related', new: 'plus' } as const

// "My experience & this job": opens under a job card or a tracker row, so the user sees what they
// already bring before opening the vacancy. Strengths come first; what is new is listed calmly and never counted.
export function FitPanel({ job, fit, check }: { job: Job; fit: Fit | undefined; check: FitCheck }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [announce, setAnnounce] = useState('')
  const controller = useRef<AbortController | null>(null)
  const id = useId()
  const stamp = useMemo(() => check.profile && profileStamp(check.profile), [check.profile])

  useEffect(() => () => controller.current?.abort(), [])

  const start = async (profile: Profile) => {
    controller.current = new AbortController()
    setBusy(true)
    setError('')
    setAnnounce(t.fit.checking)
    const result = await check.run(job, profile, controller.current.signal)
    controller.current = null
    setBusy(false)
    setAnnounce(result.ok ? t.fit.done : '')
    if (!result.ok) setError(result.message)
  }

  // A button when the comparison can run, otherwise the one thing missing.
  const runButton = (label: string) =>
    !check.profile ? (
      <p className={css.hint}>{t.fit.needProfile}</p>
    ) : !check.ready ? (
      <p className={css.hint}>{t.fit.needKey}</p>
    ) : (
      <button type="button" className={css.run} onClick={() => start(check.profile as Profile)}>
        {label}
        <span className={css.cost}>{t.fit.cost(check.cost)}</span>
      </button>
    )

  return (
    <div className={css.fit}>
      <button
        type="button"
        className={css.toggle}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => setOpen(o => !o)}
      >
        {t.fit.toggle}
        <span className="sr-only">: {job.title}</span>
      </button>
      {open && (
        <section id={`${id}-panel`} className={css.panel} aria-label={`${t.fit.toggle}: ${job.title}`} data-fit="">
          <p className="sr-only" role="status">
            {announce}
          </p>
          {busy ? (
            <div className={css.busy}>
              <p aria-hidden="true">{t.fit.checking}</p>
              <button type="button" className="ghost" onClick={() => controller.current?.abort()}>
                {t.fit.cancel}
              </button>
            </div>
          ) : fit ? (
            <>
              <Result fit={fit} id={id} />
              {stamp && fit.stamp !== stamp && (
                <div className={css.stale}>
                  <p>{t.fit.stale}</p>
                  {runButton(t.fit.refresh)}
                </div>
              )}
            </>
          ) : (
            <>
              <p className={css.intro}>{t.fit.intro}</p>
              {runButton(t.fit.run)}
            </>
          )}
          {error && !busy && (
            <p className={css.error} role="alert">
              {error}
            </p>
          )}
          {fit && !busy && (
            <div className={css.foot}>
              <span>
                {t.fit.checked(shortDate(fit.checkedAt, t.locale))}
                {fit.cost > 0 && ` · ≈ ${formatUsd(fit.cost)}`}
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

function Result({ fit, id }: { fit: Fit; id: string }) {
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
        const items = fit.items.filter(i => i.status === status)
        if (items.length === 0) return null
        return (
          <div key={status} className={css.group} data-status={status}>
            <p id={`${id}-${status}`} className={css.groupTitle}>
              <Icon name={ICONS[status]} /> {t.fit.groups[status]}
            </p>
            <ul aria-labelledby={`${id}-${status}`}>
              {items.map(item => (
                <li key={item.requirement}>
                  <Icon name={ICONS[status]} />
                  <div>
                    <span className={css.req}>{item.requirement}</span>
                    {item.nice && <span className={css.nice}>{t.fit.nice}</span>}
                    {item.note && <p className={css.note}>{item.note}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      <p className={css.reassure}>{t.fit.reassure}</p>
    </>
  )
}
