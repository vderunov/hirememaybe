import { memo } from 'react'
import { type Criteria, hasCriteria } from '../criteria.ts'
import { t } from '../i18n.ts'
import { modelInfo } from '../settings.ts'
import { customTargets, RUN_CUSTOM, type Sources, searchTargets, unresolvedNames } from '../sources.ts'
import css from './Run.module.css'

// A blocked run button takes the user to the card that unblocks it: scroll there and focus the control
// that fixes it. For sources that is the first board switch: turning a board back on is the usual fix.
export function goTo(step: string) {
  const card = document.querySelector(`[data-step="${step}"]`)
  const selector = step === 'sources' ? '[role="switch"]' : 'input:not([type="checkbox"], [type="file"]), textarea'
  const field = card?.querySelector<HTMLElement>(selector)
  card?.scrollIntoView({ block: 'center' })
  field?.focus({ preventScroll: true })
}

export const RunPanel = memo(function RunPanel({
  apiKey,
  model,
  criteria,
  sources,
  running,
  stopReady = true,
  onRun,
  onStop,
}: {
  apiKey: string
  model: string
  criteria: Criteria
  sources: Sources
  running: boolean
  // False in the first second of a run, when a stop is ignored.
  stopReady?: boolean
  onRun: () => void
  onStop: () => void
}) {
  const targets = searchTargets(sources)
  const customTotal = customTargets(sources).length
  const m = modelInfo(model)
  const unconfirmed =
    unresolvedNames(sources).length + Object.values(sources.resolved).filter(r => r.status === 'found' && !r.confirmed).length
  // What is missing, and the card where the user fixes it.
  const blocker = !apiKey
    ? { text: t.run.needKey, step: 'key' }
    : targets.length === 0
      ? { text: t.run.needSource, step: 'sources' }
      : !hasCriteria(criteria)
        ? { text: t.run.needCriteria, step: 'criteria' }
        : null
  // Only the ways that will actually be used: an enabled mode with nothing in it is not a criterion.
  const filled = {
    keywords: criteria.keywords.length > 0,
    resume: criteria.profile?.sources.includes('resume') ?? false,
    linkedin: criteria.profile?.sources.includes('linkedin') ?? false,
    prompt: criteria.prompt.trim() !== '',
  }
  const modes = criteria.modes.filter(mode => filled[mode]).map(mode => t.run.modeShort[mode])

  return (
    <aside className={css.panel}>
      <dl>
        <dt>{t.run.sources}</dt>
        <dd>
          {targets.length ? targets.map(x => x.label).join(', ') : '—'}
          {customTotal > RUN_CUSTOM && <span className={css.rotation}>{t.run.rotation(RUN_CUSTOM, customTotal)}</span>}
        </dd>
        <dt>{t.run.criteria}</dt>
        <dd>{modes.join(' + ') || '—'}</dd>
      </dl>
      {unconfirmed > 0 && !running && <p className={css.warn}>{t.run.unconfirmed(unconfirmed)}</p>}
      {running ? (
        <button type="button" className={`${css.run} ${css.busy}`} aria-disabled={!stopReady || undefined} onClick={onStop}>
          {t.run.stop}
        </button>
      ) : (
        // aria-disabled keeps the button in the tab order, so keyboard users hear what is missing.
        <button
          type="button"
          className={css.run}
          aria-disabled={blocker !== null}
          onClick={() => (blocker ? goTo(blocker.step) : onRun())}
        >
          {blocker?.text ?? t.run.start}
        </button>
      )}
      <p className={css.cost}>{t.run.cost(m.perSearch)}</p>
    </aside>
  )
})
