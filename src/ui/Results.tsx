import { type CSSProperties, memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Job, Phase, Source } from '../agent/search.ts'
import { t } from '../i18n.ts'
import { approx, estimateCost, formatUsd, totalTokens, type Usage } from '../lib/cost.ts'
import { freshness, postedWhen } from '../lib/dates.ts'
import { keepRange } from '../lib/text.ts'
import { top50Rank } from '../sources.ts'
import { STATUSES, type Status, type Tracked, type Tracker } from '../tracker.ts'
import { type FitCheck, FitPanel } from './FitPanel.tsx'
import { Icon } from './Icon.tsx'
import css from './Run.module.css'
import { HOT_MATCH, Sparkler } from './Sparkler.tsx'

// A location that already says the job is remote, in either interface language.
const REMOTE_WORD = /remote|віддален|дистанційн/i

export type RunState = {
  status: 'running' | 'done' | 'error'
  jobs: Job[]
  seen: string[] // jobs that were already in the tracker before this run
  // Tracked jobs the agent met and left alone. Undefined when it was not asked to skip any.
  skipped?: number
  log: { text: string; tone?: 'ok' | 'warn' }[]
  usage: Usage
  model: string
  startedAt: number
  progress?: { phase: Phase; step: number }
  // Ended by the user's stop, not by the agent.
  stopped?: boolean
  // Ended by a per-run limit: the summary says which one and how many jobs were saved.
  early?: boolean
  summary?: string
  sources?: Source[]
  message?: string
}

export const Results = memo(function Results({
  run,
  tracker,
  stopReady = true,
  fitCheck,
  onStop,
  onMore,
  onStatus,
}: {
  run: RunState
  tracker: Tracker
  fitCheck: FitCheck
  // False in the first second of a run, when a stop is ignored.
  stopReady?: boolean
  onStop: () => void
  // Continues the last search on Djinni's next listing pages. Undefined when there is nothing to continue.
  onMore?: () => void
  onStatus: (url: string, status: Status) => void
}) {
  const logRef = useRef<HTMLDivElement>(null)
  // Verified jobs first: an unverified one may already be closed, however well it matches.
  const jobs = useMemo(
    () => [...run.jobs].sort((a, b) => Number(!a.verified) - Number(!b.verified) || b.matchScore - a.matchScore),
    [run.jobs],
  )
  const seen = useMemo(() => new Set(run.seen), [run.seen])
  const cost = estimateCost(run.usage, run.model)
  // A search the user stopped, or one a limit ended early, did not finish looking: no "nothing found" advice.
  const stoppedEmpty = run.stopped && jobs.length === 0
  const nothing = jobs.length === 0 && run.status === 'done' && !run.stopped && !run.early
  // Skipped jobs are not in the list, so say they exist: "nothing found" alone would read as a failed search.
  const note = nothing
    ? run.skipped === undefined
      ? t.results.empty
      : t.results.noNew(run.skipped)
    : run.status !== 'running' && run.skipped
      ? t.results.skipped(run.skipped)
      : null

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll to the bottom whenever a log line is added
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [run.log.length])

  return (
    <section className={css.results} aria-labelledby="results-title">
      <div className={css.head}>
        <h2 id="results-title">
          {/* "Found 0 jobs" read as a finished, empty search: over an error, mid-run, or after the user's stop. */}
          {run.status === 'error' && jobs.length === 0 ? (
            t.results.failed
          ) : run.status === 'running' && jobs.length === 0 ? (
            t.results.searching
          ) : stoppedEmpty ? (
            t.results.stopped
          ) : (
            <>
              {t.results.foundBefore}
              <em>{jobs.length}</em>
              {t.results.foundAfter(jobs.length)}
            </>
          )}
        </h2>
        <div className={css.meta}>
          {/* A turn cut mid-stream can cost money with no tokens reported: only its searches are known. */}
          {(totalTokens(run.usage) > 0 || cost > 0) && (
            <span>
              {totalTokens(run.usage).toLocaleString(t.locale)} {t.results.tokens} · {approx(formatUsd(cost))}
            </span>
          )}
          {run.status === 'running' && (
            <button type="button" className="ghost" aria-disabled={!stopReady || undefined} onClick={onStop}>
              {t.results.stop}
            </button>
          )}
        </div>
      </div>

      {/* Not announced: the agent logs every page it opens. Progress below announces the phase instead. */}
      <div className={css.log} ref={logRef} role="log" aria-live="off">
        {run.log.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the log only grows, so an index is a stable key
          <div key={i} data-tone={line.tone}>
            {line.text}
          </div>
        ))}
      </div>
      {run.status === 'running' && <Progress run={run} />}

      {run.status === 'error' && (
        <p className={css.error} role="alert">
          {run.message}
        </p>
      )}
      {/* Always present, so screen readers notice when the completion text appears. */}
      <p className="sr-only" role="status">
        {run.status === 'done' ? (run.stopped ? t.results.announceStopped : t.results.announceDone)(jobs.length) : ''}
      </p>
      {/* "Search stopped." under the "Search stopped" heading only repeats it. */}
      {run.summary && !(stoppedEmpty && run.summary === t.agent.stopped) && (
        <p className={css.summary}>
          <b>{t.results.agentSays}</b>
          {run.summary}
        </p>
      )}
      {run.sources && run.sources.length > 0 && (
        <p className={css.sources}>
          {t.results.sources}{' '}
          {run.sources.map((source, i) => (
            <span key={source.url}>
              {i > 0 && ' · '}
              <a href={source.url} target="_blank" rel="noopener noreferrer">
                {source.title}
              </a>
            </span>
          ))}
        </p>
      )}

      {note && <p className={css.empty}>{note}</p>}
      {jobs.length > 0 && (
        <div className={css.jobs}>
          {jobs.map(job => (
            <JobCard
              key={job.url}
              job={job}
              seen={seen.has(job.url)}
              tracked={tracker[job.url]}
              fitCheck={fitCheck}
              onStatus={onStatus}
            />
          ))}
        </div>
      )}
      {/* At the end of the list, where "is that all?" comes up, and next to the way to see more. */}
      {run.status === 'done' && <p className={css.coverage}>{t.results.coverage}</p>}
      {run.status === 'done' && onMore && (
        <div className={css.more}>
          <button type="button" className="ghost" onClick={onMore}>
            {t.results.more}
          </button>
          <span>{t.results.moreHint}</span>
        </div>
      )}
    </section>
  )
})

const JobCard = memo(function JobCard({
  job,
  seen,
  tracked,
  fitCheck,
  onStatus,
}: {
  job: Job
  seen: boolean
  // The tracker's copy: its status and saved comparison. Missing if the user deleted it meanwhile.
  tracked: Tracked | undefined
  fitCheck: FitCheck
  onStatus: (url: string, status: Status) => void
}) {
  const status = tracked?.status
  const rank = top50Rank(job.url)
  // The level as the profile card shows it ("Senior"): Ukrainian IT uses the English levels too. "Remote" in the
  // interface language, and not at all when the location already says it ("Віддалено, будь-де").
  const level = job.seniority && job.seniority[0].toUpperCase() + job.seniority.slice(1)
  const remote = job.remote && !REMOTE_WORD.test(job.location ?? '') ? t.results.remote : null
  const tags = [level, remote, job.location]
    .filter((tag): tag is string => !!tag)
    .filter((tag, i, all) => all.findIndex(other => other.toLowerCase() === tag.toLowerCase()) === i)
  return (
    <article className={css.job}>
      <div className={css.jtop}>
        <div className={css.ring} style={{ '--p': job.matchScore } as CSSProperties}>
          {/* 0 means the model gave no score, not a 0% match. */}
          <span aria-hidden="true">{job.matchScore || '—'}</span>
          <span className="sr-only">{job.matchScore ? t.results.match(job.matchScore) : t.results.noMatch}</span>
          {job.matchScore >= HOT_MATCH && <Sparkler className={css.tip} />}
        </div>
        <div>
          <h3>{job.title}</h3>
          <div className={css.company}>{job.company || t.results.noCompany}</div>
        </div>
        {seen && <span className={css.seen}>{t.results.seen}</span>}
      </div>
      <div className={css.tags}>
        <span className={css.tag} data-kind="source">
          {job.host.replace(/^www\./, '')}
        </span>
        {job.verified === false && (
          <span className={css.tag} data-kind="warn" title={t.results.unverifiedHint}>
            <Icon name="warning" /> {t.results.unverified}
            <span className="sr-only">. {t.results.unverifiedHint}</span>
          </span>
        )}
        {rank && (
          <span className={css.tag} data-kind="top50">
            {t.results.top50(rank)}
          </span>
        )}
        {job.postedAt && (
          <span className={css.tag} data-kind="date" data-fresh={freshness(job.postedAt)}>
            <Icon name="clock" /> <span aria-hidden="true">{postedWhen(job.postedAt, t.locale)}</span>
            <span className="sr-only">{t.results.posted(postedWhen(job.postedAt, t.locale))}</span>
          </span>
        )}
        {job.salary && (
          <span className={css.tag} data-kind="money">
            {keepRange(job.salary)}
          </span>
        )}
        {tags.map(tag => (
          <span key={tag} className={css.tag}>
            {tag}
          </span>
        ))}
      </div>
      {job.matchReason && <p className={css.why}>{job.matchReason}</p>}
      <div className={css.actions}>
        <a className={css.open} href={job.url} target="_blank" rel="noopener noreferrer">
          {t.results.open}
          <span className="sr-only">: {job.title}</span>
        </a>
        {status && (
          <select
            value={status}
            onChange={e => onStatus(job.url, e.target.value as Status)}
            aria-label={t.results.status(job.title)}
            data-status={status}
          >
            {STATUSES.map(s => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        )}
      </div>
      {tracked && <FitPanel job={job} fit={tracked.fit} check={fitCheck} narrow />}
    </article>
  )
})

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

// What the agent is doing now, how long it has run and which step it is on. Lives outside the log:
// only the phase is announced when it changes; the step and the ticking timer are not.
function Progress({ run }: { run: RunState }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const phase = run.progress ? t.results.phases[run.progress.phase] : t.results.working
  return (
    <p className={css.progress}>
      <span className={css.cursor} role="status">
        {phase}
      </span>
      {run.progress && <span> · {t.results.step(run.progress.step)}</span>}
      <span aria-hidden="true"> · {clock(now - run.startedAt)}</span>
    </p>
  )
}
