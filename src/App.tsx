import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import css from './App.module.css'
import { searchQueries } from './agent/prompt.ts'
import { backupDue, keepStorage, loadBackup } from './backup.ts'
import { type Criteria, loadCriteria, rememberSearch, sameAsLastSearch, saveCriteria } from './criteria.ts'
import { confirmFact } from './fit.ts'
import { lang, setLang, t } from './i18n.ts'
import { emptyUsage } from './lib/cost.ts'
import { providerFor } from './providers/load.ts'
import { PROVIDERS, type ProviderId } from './providers/registry.ts'
import {
  keyFor,
  lastModel,
  loadKey,
  loadSettings,
  type ModelId,
  markChecked,
  modelInfo,
  providerOf,
  saveKey,
  saveModel,
  wasChecked,
} from './settings.ts'
import {
  coveredKeys,
  djinniDepth,
  loadSources,
  markSearched,
  onSources,
  type Sources,
  saveSources,
  searchTargets,
} from './sources.ts'
import {
  addFound,
  knownUrls,
  loadTracker,
  markVerified,
  refound,
  type Status,
  saveTracker,
  setFit,
  type Tracker,
  update,
} from './tracker.ts'
import { ApiKeyCard, type KeyStatus } from './ui/ApiKeyCard.tsx'
import { CriteriaCard } from './ui/CriteriaCard.tsx'
import type { FitCheck } from './ui/FitPanel.tsx'
import { goTo } from './ui/goTo.ts'
import { Results, type RunState } from './ui/Results.tsx'
import { RunPanel } from './ui/RunPanel.tsx'
import { SantaHat } from './ui/SantaHat.tsx'
import { SourcesCard } from './ui/SourcesCard.tsx'
import { SpendPill } from './ui/SpendPill.tsx'
import { TrackerView } from './ui/TrackerView.tsx'

const initial = loadSettings()

// A key checked earlier in this tab, with this model, is still good after a reload.
const keyStatus = (model: string, apiKey: string): KeyStatus =>
  apiKey ? { kind: wasChecked(model, apiKey) ? 'ok' : 'unchecked' } : { kind: 'empty' }

const REPO = 'https://github.com/vderunov/hirememaybe'
const VIEW_KEY = 'hmm:v1:view'
const STOP_DELAY = 1000
// Each language in its own name, after the visible code: "UK" alone is read letter by letter,
// and voice control users still say the code they see.
const LANG_NAMES = { uk: 'Українська', en: 'English' }
// GitHub's mark (Octicons mark-github, 16×16).
const GITHUB_MARK =
  'M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z'

export function App() {
  // A reload keeps the open view; per tab, so a new tab starts at search.
  // Blocked cookies make storage throw: then every load starts at search.
  const [view, setViewState] = useState<'search' | 'tracker'>(() => {
    try {
      return sessionStorage.getItem(VIEW_KEY) === 'tracker' ? 'tracker' : 'search'
    } catch {
      return 'search'
    }
  })
  // Each view opens at its top, not at the scroll position the other one left behind.
  const setView = useCallback((next: 'search' | 'tracker') => {
    setViewState(next)
    try {
      sessionStorage.setItem(VIEW_KEY, next)
    } catch {
      // Blocked storage: a reload opens search.
    }
    document.documentElement.scrollTop = 0
  }, [])
  const [apiKey, setApiKey] = useState(initial.apiKey)
  const [remember, setRemember] = useState(initial.remember)
  const [model, setModel] = useState(initial.model)
  const [status, setStatus] = useState<KeyStatus>(() => keyStatus(initial.model, initial.apiKey))
  // The key the API calls get: empty while the field holds another provider's key.
  const usableKey = keyFor(apiKey, providerOf(model))
  // Read when a request starts, not passed down: a new key or model on every keystroke would re-render
  // every card that can start a request.
  const live = useRef({ apiKey: usableKey, model })
  useEffect(() => {
    live.current = { apiKey: usableKey, model }
  }, [usableKey, model])
  const getKey = useCallback(() => live.current.apiKey, [])
  // Remembered for a reload; an error forgets it. Other states (a new key, model or provider) are not a verdict.
  useEffect(() => {
    if (status.kind === 'ok' || status.kind === 'error') markChecked(model, apiKey, status.kind === 'ok')
  }, [status, model, apiKey])
  const hasKey = usableKey !== ''
  const current = useRef<object | null>(null)
  const [criteria, setCriteria] = useState(loadCriteria)
  const criteriaRef = useRef(criteria)
  const [sources, setSources] = useState(loadSources)
  const sourcesRef = useRef(sources)

  const [tracker, setTracker] = useState(loadTracker)
  const trackerRef = useRef(tracker)
  const [run, setRun] = useState<RunState | null>(null)
  // Per store, so a later successful tracker save does not hide that the sources failed to save.
  const [storageFull, setStorageFull] = useState({ tracker: false, sources: false, criteria: false })

  const [backup, setBackup] = useState(loadBackup)

  const updateTracker = useCallback((fn: (current: Tracker) => Tracker) => {
    const prev = trackerRef.current
    const next = fn(prev)
    // The first saved job is the moment the tracker starts to hold something worth keeping.
    if (Object.keys(prev).length === 0 && Object.keys(next).length > 0) keepStorage()
    // Emptied (Clear all, or the last job deleted): the finished search's cards would point at nothing.
    if (Object.keys(prev).length > 0 && Object.keys(next).length === 0) setRun(r => (r?.status === 'running' ? r : null))
    trackerRef.current = next
    setTracker(next)
    const saved = saveTracker(next)
    setStorageFull(f => ({ ...f, tracker: !saved }))
  }, [])

  // Saved here, not inside a state updater: React may run an updater twice, and a save is a side effect.
  const updateSources = useCallback((fn: (current: Sources) => Sources) => {
    const next = fn(sourcesRef.current)
    sourcesRef.current = next
    setSources(next)
    const saved = saveSources(next)
    setStorageFull(f => ({ ...f, sources: !saved }))
  }, [])

  const updateCriteria = useCallback((patch: Partial<Criteria>) => {
    const next = { ...criteriaRef.current, ...patch }
    criteriaRef.current = next
    setCriteria(next)
    const saved = saveCriteria(next)
    setStorageFull(f => ({ ...f, criteria: !saved }))
  }, [])
  const abort = useRef<AbortController | null>(null)
  // The start button becomes Stop in the same place, so a quick second Enter would cancel the search
  // the user just started. Stop requests in the first second are ignored, and the Stop buttons look
  // inactive until then, so an early click does not seem broken.
  const startedAt = useRef(0)
  const [stopReady, setStopReady] = useState(false)
  const stopTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(stopTimer.current), [])
  const resultsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    document.title = view === 'tracker' ? `${t.app.tabTracker} · hire me, maybe` : 'hire me, maybe'
  }, [view])

  // The last Djinni listing page per query after a search, for "search further". Kept with the criteria it was
  // for: after a change the next search starts from the first page again.
  const [depth, setDepth] = useState<{ criteria: Criteria; pages: Record<string, number> } | null>(null)

  const startSearch = useCallback(
    async (further = false) => {
      abort.current?.abort()
      const from = further && depth?.criteria === criteria ? depth.pages : undefined
      // Further goes on Djinni only, the one board that pages: DOU loads more jobs only from a button on its page.
      const runSources: Sources = from
        ? {
            ...sources,
            boards: Object.fromEntries(Object.keys(sources.boards).map(id => [id, id === 'djinni'])) as Sources['boards'],
            custom: [],
            top50: { ...sources.top50, on: false },
          }
        : sources
      // What this run searches; once it finishes, what it covered goes to the back of the rotation.
      const targets = searchTargets(runSources)
      // Only when the request is the one the last search had: after a change the tracked jobs are weighed again.
      const known = from || sameAsLastSearch(criteria) ? knownUrls(trackerRef.current, targets) : []
      const controller = new AbortController()
      abort.current = controller
      startedAt.current = Date.now()
      setStopReady(false)
      clearTimeout(stopTimer.current)
      stopTimer.current = setTimeout(() => setStopReady(true), STOP_DELAY)
      setRun({
        status: 'running',
        jobs: [],
        seen: [],
        skipped: known.length ? 0 : undefined,
        log: [{ text: t.app.preparing }],
        usage: emptyUsage(),
        // The cost is priced with the model that ran, even if the user picks another one afterwards.
        model,
        startedAt: Date.now(),
      })
      const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior }))
      // A finished turn is the only proof a stopped search gives that the key works.
      let answered = false
      let saved = 0
      try {
        const { runSearch } = await providerFor(model)
        const result = await runSearch({
          apiKey: usableKey,
          model,
          criteria,
          sources: runSources,
          known,
          djinniFrom: from,
          signal: controller.signal,
          onEvent: event => {
            if (event.type === 'jobs') {
              saved += event.jobs.length
              const seen = event.jobs.filter(j => trackerRef.current[j.url]).map(j => j.url)
              // A job already tracked shows what the tracker keeps for it, so the two views agree.
              const shown = event.jobs.map(j => {
                const known = trackerRef.current[j.url]
                return known ? { ...j, ...refound(known, j) } : j
              })
              updateTracker(t => addFound(t, event.jobs))
              setRun(r => r && { ...r, jobs: [...r.jobs, ...shown], seen: [...r.seen, ...seen] })
            } else if (event.type === 'progress') {
              setRun(r => r && { ...r, progress: { phase: event.phase, step: event.step } })
            } else if (event.type === 'log') {
              setRun(r => r && { ...r, log: [...r.log, { text: event.text, tone: event.tone }] })
            } else if (event.type === 'verified') {
              const urls = event.urls
              const verified = new Set(urls)
              updateTracker(t => markVerified(t, urls))
              setRun(r => r && { ...r, jobs: r.jobs.map(j => (verified.has(j.url) ? { ...j, verified: true } : j)) })
            } else if (event.type === 'known') {
              setRun(r => r && { ...r, skipped: event.count })
            } else {
              answered = true
              setRun(r => r && { ...r, usage: event.usage })
            }
          },
        })
        const stopped = result.ok && 'stopped' in result
        const queries = searchQueries(criteria)
        // A further run that saved nothing has nothing more to give: past its last page Djinni sends the agent to
        // the list of all jobs, and the pages left may simply not fit.
        if (from && result.ok && !('stopped' in result) && saved === 0) setDepth(null)
        else if (result.ok && runSources.boards.djinni && queries.length)
          setDepth({ criteria, pages: djinniDepth(queries, result.opened, from) })
        // A search that got answers proves the key works, even if it was never checked in this tab.
        // One stopped before its first answer proves nothing.
        if (result.ok && (!stopped || answered)) setStatus(s => (s.kind === 'unchecked' ? { kind: 'ok' } : s))
        if (result.ok && !stopped) {
          updateSources(s => markSearched(s, coveredKeys(targets, result.opened)))
          rememberSearch(criteria)
        }
        setRun(
          r =>
            r &&
            (result.ok
              ? { ...r, status: 'done', stopped, early: result.early, summary: result.summary, sources: result.sources }
              : { ...r, status: 'error', message: result.message }),
        )
      } catch {
        setRun(r => r && { ...r, status: 'error', message: t.moduleFailed })
      }
    },
    [usableKey, model, criteria, sources, depth, updateTracker, updateSources],
  )

  const stopSearch = useCallback(() => {
    if (Date.now() - startedAt.current >= STOP_DELAY) abort.current?.abort()
  }, [])

  const updateKey = useCallback(
    (value: string) => {
      current.current = null
      setApiKey(value)
      saveKey(providerOf(model), value, remember)
      setStatus({ kind: value ? 'unchecked' : 'empty' })
    },
    [model, remember],
  )

  const updateRemember = useCallback(
    (value: boolean) => {
      setRemember(value)
      saveKey(providerOf(model), apiKey, value)
    },
    [model, apiKey],
  )

  const updateModel = useCallback(
    (value: ModelId) => {
      current.current = null
      setModel(value)
      saveModel(value)
      setStatus(s => (s.kind === 'empty' ? s : keyStatus(value, apiKey)))
    },
    [apiKey],
  )

  // Each provider keeps its own key; switching shows the next provider's key and the model last used with it.
  // A key passed along was pasted under the wrong provider: it moves to the next one.
  const updateProvider = useCallback(
    (next: ProviderId, moved?: string) => {
      current.current = null
      const nextModel = lastModel(next)
      if (moved !== undefined) {
        saveKey(providerOf(model), '', remember)
        saveKey(next, moved, remember)
      }
      const key = loadKey(next)
      setModel(nextModel)
      saveModel(nextModel)
      setApiKey(key)
      setStatus(keyStatus(nextModel, key))
    },
    [model, remember],
  )

  const forgetKey = useCallback(() => updateKey(''), [updateKey])

  const updateStatus = useCallback(
    (url: string, status: Status) => updateTracker(t => update(t, url, { status })),
    [updateTracker],
  )

  const check = useCallback(async () => {
    if (!usableKey) return
    const checked = { apiKey, model }
    current.current = checked
    setStatus({ kind: 'checking' })
    let next: KeyStatus
    try {
      const { checkKey } = await providerFor(model)
      const result = await checkKey(usableKey, model)
      next = result.ok ? { kind: 'ok' } : { kind: 'error', message: result.message }
    } catch {
      next = { kind: 'error', message: t.moduleFailed }
    }
    // Ignore a stale answer if the key or model changed while we waited.
    if (current.current === checked) setStatus(next)
  }, [apiKey, usableKey, model])

  // Any answer from the API proves the key works, even if it was never checked in this tab.
  const keyWorks = useCallback(() => setStatus(s => (s.kind === 'unchecked' ? { kind: 'ok' } : s)), [])

  // The profile is compared even when resume/LinkedIn is switched off for the search: it is still the user's.
  const fitCost = modelInfo(model).perFit
  const fitCheck = useMemo<FitCheck>(
    () => ({
      profile: criteria.profile,
      ready: hasKey,
      cost: fitCost,
      run: async (job, profile, signal) => {
        const { apiKey, model } = live.current
        // The comparison sends the profile; a page on a site nobody chose must not get a provider that
        // opens any URL to carry it out.
        const provider = PROVIDERS[providerOf(model)]
        if (provider.opensAnyUrl && trackerRef.current[job.url]?.fromFile && !onSources(sourcesRef.current, job.url))
          return { ok: false, message: t.fit.untrusted(job.host, provider.label) }
        try {
          const { checkFit } = await providerFor(model)
          const result = await checkFit({ apiKey, model, job, profile, signal })
          if (result.ok) {
            updateTracker(current => setFit(current, job.url, result.fit))
            keyWorks()
          }
          return result
        } catch {
          return { ok: false, message: t.moduleFailed }
        }
      },
      goTo: step => {
        setView('search')
        requestAnimationFrame(() => goTo(step))
      },
      confirm: (job, fit, profile, requirement, mine) => {
        const next = confirmFact(profile, fit, requirement, mine)
        updateCriteria({ profile: next.profile })
        updateTracker(current => setFit(current, job.url, next.fit))
      },
    }),
    [hasKey, fitCost, criteria.profile, updateTracker, setView, updateCriteria, keyWorks],
  )

  const fresh = Object.values(tracker).filter(j => j.status === 'new').length
  const due = backupDue(tracker, backup)

  return (
    <>
      <a href="#main" className="skip">
        {t.app.skip}
      </a>
      <header className={css.top}>
        <div className={`wrap ${css.bar}`}>
          <button type="button" className={css.logo} onClick={() => setView('search')}>
            hire me, <b>maybe</b>
          </button>
          <nav className={css.tabs}>
            <button type="button" aria-current={view === 'search' ? 'page' : undefined} onClick={() => setView('search')}>
              <span className={css.tabLabel}>{t.app.tabSearch}</span>
            </button>
            <button type="button" aria-current={view === 'tracker' ? 'page' : undefined} onClick={() => setView('tracker')}>
              <span className={css.tabLabel}>{t.app.tabTracker}</span>{' '}
              {/* The badge counts jobs still to look at, not everything tracked. */}
              {fresh > 0 && (
                <>
                  <span className={css.count} aria-hidden="true">
                    {fresh}
                  </span>
                  <span className="sr-only">{t.app.fresh(fresh)}</span>
                </>
              )}
              {due && (
                <>
                  <span className={css.backupDot} aria-hidden="true" title={t.tracker.backupTitle} />
                  <span className="sr-only">{t.app.backupDue}</span>
                </>
              )}
            </button>
          </nav>
          <span className="spacer" />
          <span className={css.pill} data-kind={status.kind}>
            <span className={css.dot} />
            <span className={css.pillText}>
              {status.kind === 'ok'
                ? t.app.keyPill.ok
                : status.kind === 'empty'
                  ? t.app.keyPill.empty
                  : status.kind === 'error'
                    ? t.app.keyPill.error
                    : t.app.keyPill.unchecked}
            </span>
          </span>
          <SpendPill className={css.spend} />
          {/* Switching reloads the page, which would throw away a running search. aria-disabled, not disabled:
              the buttons stay in the tab order, so keyboard and screen reader users hear why. */}
          <fieldset
            className={css.lang}
            aria-label={t.app.langLabel}
            title={run?.status === 'running' ? t.app.langBusy : undefined}
          >
            {(['uk', 'en'] as const).map(l => (
              <button
                key={l}
                type="button"
                aria-pressed={lang === l}
                aria-disabled={run?.status === 'running' || undefined}
                aria-describedby={run?.status === 'running' ? 'lang-busy' : undefined}
                lang={l}
                onClick={() => run?.status !== 'running' && setLang(l)}
              >
                {l.toUpperCase()} <span className="sr-only">{LANG_NAMES[l]}</span>
              </button>
            ))}
            {run?.status === 'running' && (
              <span id="lang-busy" className="sr-only">
                {t.app.langBusy}
              </span>
            )}
          </fieldset>
          <a className={css.source} href={REPO} target="_blank" rel="noopener noreferrer" title={t.app.source}>
            <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d={GITHUB_MARK} />
            </svg>
            <span className="sr-only">{t.app.source}</span>
          </a>
        </div>
      </header>

      {Object.values(storageFull).some(Boolean) && (
        <p className={`wrap ${css.alert}`} role="alert">
          {t.storageFull}
        </p>
      )}
      <main className="wrap" id="main" tabIndex={-1}>
        {view === 'search' ? (
          <>
            <section className={css.hero}>
              <h1>
                <SantaHat />
                {t.app.heroStart}
                <em>{t.app.heroAccent}</em>
              </h1>
              <p className={css.lead}>{t.app.lead}</p>
            </section>

            <div className={css.layout}>
              <div className={css.grid}>
                <ApiKeyCard
                  apiKey={apiKey}
                  remember={remember}
                  model={model}
                  status={status}
                  onKey={updateKey}
                  onRemember={updateRemember}
                  onModel={updateModel}
                  onProvider={updateProvider}
                  onCheck={check}
                  onForget={forgetKey}
                />
                <SourcesCard sources={sources} onChange={updateSources} hasKey={hasKey} getKey={getKey} model={model} />
                <CriteriaCard
                  criteria={criteria}
                  onChange={updateCriteria}
                  hasKey={hasKey}
                  getKey={getKey}
                  model={model}
                  onKeyWorks={keyWorks}
                />
              </div>
              <RunPanel
                apiKey={usableKey}
                model={model}
                criteria={criteria}
                sources={sources}
                running={run?.status === 'running'}
                stopReady={stopReady}
                onRun={() => startSearch()}
                onStop={stopSearch}
              />
            </div>
            <div ref={resultsRef}>
              {run && (
                <Results
                  run={run}
                  tracker={tracker}
                  stopReady={stopReady}
                  fitCheck={fitCheck}
                  onStop={stopSearch}
                  onMore={
                    usableKey && sources.boards.djinni && depth?.criteria === criteria ? () => startSearch(true) : undefined
                  }
                  onStatus={updateStatus}
                />
              )}
            </div>
          </>
        ) : (
          <TrackerView
            tracker={tracker}
            onChange={updateTracker}
            backup={backup}
            onBackup={setBackup}
            fitCheck={fitCheck}
            onSearch={() => {
              setView('search')
              requestAnimationFrame(() => document.getElementById('main')?.focus())
            }}
          />
        )}
      </main>

      <footer className={css.footer}>
        <div className="wrap">
          <p className={css.aiNote}>{t.app.aiNote}</p>
          <span>{t.app.footer}</span> ·{' '}
          <a href={REPO} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>{' '}
          ·{' '}
          <a href="https://www.linkedin.com/in/vderunov/" target="_blank" rel="noopener noreferrer">
            LinkedIn
          </a>{' '}
          ·{' '}
          <a className={css.build} href={`${REPO}/commit/${__COMMIT__}`} target="_blank" rel="noopener noreferrer">
            {__COMMIT__}
          </a>
        </div>
      </footer>
    </>
  )
}
