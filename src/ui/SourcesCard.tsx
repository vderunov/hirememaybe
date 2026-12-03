import { memo, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { TOP50 } from '../data/top50.ts'
import { lang, t } from '../i18n.ts'
import { classifySource } from '../lib/validate.ts'
import { providerFor } from '../providers/load.ts'
import {
  type BOARDS,
  COMPANY_TYPES,
  MAIN_BOARDS,
  MAX_CUSTOM,
  type Resolution,
  type Sources,
  sourceKey,
  top50Companies,
  unresolvedNames,
  WEB3_BOARDS,
} from '../sources.ts'
import { ChipInput } from './ChipInput.tsx'
import { BoardLogo } from './Logos.tsx'
import css from './Sources.module.css'

// One resolve request has 10 web searches, so names are resolved in batches.
const RESOLVE_BATCH = 10

const describe = (value: string) => {
  const input = classifySource(value)
  if (input.kind === 'url') return { tone: 'url' as const, tag: 'url', label: input.url.replace('https://', '') }
  if (input.kind === 'name') return { tone: 'name' as const, tag: t.sources.tagName, label: value }
  return { tone: 'bad' as const, tag: t.sources.tagBad, label: value, title: input.reason }
}

export const SourcesCard = memo(function SourcesCard({
  sources,
  onChange,
  hasKey,
  getKey,
  model,
}: {
  sources: Sources
  // Takes an update, not a value: a resolve that finishes later must not undo edits made meanwhile.
  onChange: (update: (current: Sources) => Sources) => void
  hasKey: boolean
  // Read when the request starts: the key itself as a prop would re-render the card on every keystroke.
  getKey: () => string
  model: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const id = useId()
  const pending = unresolvedNames(sources)
  const batch = pending.slice(0, RESOLVE_BATCH)
  const bad = sources.custom.flatMap(value => {
    const input = classifySource(value)
    return input.kind === 'bad' ? [{ value, reason: input.reason }] : []
  })
  const names = sources.custom.filter(v => classifySource(v).kind === 'name' && sources.resolved[v])
  const web3On = WEB3_BOARDS.filter(b => sources.boards[b.id]).length
  const mainOn = sources.top50.on || MAIN_BOARDS.some(b => sources.boards[b.id])
  // Open at first only for someone who already uses a web3 board; afterwards it follows the user's clicks,
  // so switching the last board off does not snap the section shut.
  const [web3Open, setWeb3Open] = useState(web3On > 0)

  const list = useRef<HTMLUListElement>(null)
  const resolveButton = useRef<HTMLButtonElement>(null)
  // Answers replace a row's buttons, and Retry or a finished resolve removes the button that had focus:
  // move focus to the row's new first button, or back to Resolve when the row is gone.
  const focusRow = (name: string) =>
    requestAnimationFrame(() => {
      const row = [...(list.current?.querySelectorAll('li') ?? [])].find(li => li.dataset.name === name)
      const target = row?.querySelector('button') ?? resolveButton.current
      target?.focus()
    })

  const answer = (name: string, r: Resolution | null) => {
    onChange(s => {
      const resolved = { ...s.resolved }
      if (r) resolved[name] = r
      else delete resolved[name]
      return { ...s, resolved }
    })
    focusRow(name)
  }

  const resolve = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { resolveCompanies } = await providerFor(model)
      const result = await resolveCompanies(getKey(), model, batch)
      if (result.ok) {
        const hadFocus = document.activeElement === resolveButton.current
        // Outside an event handler React commits later; render now so focusRow finds the new rows.
        // A name removed while the request ran stays removed: keep only answers for names still in the list.
        flushSync(() =>
          onChange(s => {
            const resolved = { ...s.resolved }
            const listed = new Set(s.custom)
            for (const [name, r] of Object.entries(result.resolved)) if (listed.has(name)) resolved[name] = r
            return { ...s, resolved }
          }),
        )
        if (hadFocus) focusRow(batch[0])
      } else setError(result.message)
    } catch {
      setError(t.moduleFailed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card" aria-labelledby={`${id}-title`} data-step="sources">
      <div className="step">
        <span className="n">02</span>
        <div>
          <h2 id={`${id}-title`}>{t.sources.title}</h2>
        </div>
      </div>

      <div className={css.boards}>
        {MAIN_BOARDS.map(b => (
          <BoardSwitch key={b.id} board={b} sources={sources} onChange={onChange} />
        ))}
      </div>

      <div className={css.top50} data-on={sources.top50.on}>
        <label className={css.board}>
          <span className={css.mark} data-board="top50" aria-hidden="true">
            50
          </span>
          <span>
            <b>{t.sources.top50Label}</b>
            <small>{t.sources.top50Sub(TOP50.edition[lang], top50Companies(sources).length)}</small>
          </span>
          <span className="spacer" />
          <input
            type="checkbox"
            role="switch"
            checked={sources.top50.on}
            aria-checked={sources.top50.on}
            onChange={e => {
              const on = e.target.checked
              onChange(s => ({ ...s, top50: { ...s.top50, on } }))
            }}
          />
        </label>
        {sources.top50.on && (
          <div className={css.types}>
            <fieldset aria-label={t.sources.top50Types} className={css.typeChips}>
              <button
                type="button"
                aria-pressed={sources.top50.types.length === 0}
                onClick={() => onChange(s => ({ ...s, top50: { ...s.top50, types: [] } }))}
              >
                {t.sources.top50All}
              </button>
              {COMPANY_TYPES.map(type => {
                const pressed = sources.top50.types.includes(type)
                return (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={pressed}
                    onClick={() =>
                      onChange(s => {
                        const types = s.top50.types.includes(type)
                          ? s.top50.types.filter(x => x !== type)
                          : [...s.top50.types, type]
                        return { ...s, top50: { ...s.top50, types } }
                      })
                    }
                  >
                    {t.sources.top50Type[type]}
                  </button>
                )
              })}
            </fieldset>
            <a href={TOP50.article} target="_blank" rel="noopener noreferrer" className={css.attribution}>
              {t.sources.top50Source}
              <span aria-hidden="true"> ↗</span>
            </a>
          </div>
        )}
      </div>

      <details className={css.web3} open={web3Open} onToggle={e => setWeb3Open(e.currentTarget.open)}>
        <summary>
          <span>
            <b>{t.sources.web3Title}</b>
            <small>{t.sources.web3Sub}</small>
          </span>
          {web3On > 0 && <span className={css.web3Count}>{t.sources.web3On(web3On)}</span>}
        </summary>
        <div className={css.boards}>
          {WEB3_BOARDS.map(b => (
            <BoardSwitch key={b.id} board={b} sources={sources} onChange={onChange} />
          ))}
        </div>
        {web3On > 0 && mainOn && (
          <div className={css.web3Shared}>
            <p>{t.sources.web3Shared}</p>
            <button
              type="button"
              className="ghost"
              onClick={() =>
                onChange(s => ({
                  ...s,
                  boards: { ...s.boards, ...Object.fromEntries(MAIN_BOARDS.map(b => [b.id, false])) },
                  top50: { ...s.top50, on: false },
                }))
              }
            >
              {t.sources.web3Only}
            </button>
          </div>
        )}
      </details>

      <label className="lbl" htmlFor={`${id}-custom`}>
        {t.sources.custom}
      </label>
      <ChipInput
        id={`${id}-custom`}
        values={sources.custom}
        onChange={custom => {
          // Forget what we resolved for names the user removed.
          const listed = new Set(custom)
          const keep = <T,>(record: Record<string, T>) =>
            Object.fromEntries(Object.entries(record).filter(([name]) => listed.has(name)))
          onChange(s => ({ ...s, custom, resolved: keep(s.resolved), lastSearched: keep(s.lastSearched) }))
        }}
        max={MAX_CUSTOM}
        maxLength={200}
        placeholder={t.sources.placeholder}
        describe={describe}
        sameAs={sourceKey}
      />
      <div className={css.hint}>
        <span>
          {sources.custom.length} / {MAX_CUSTOM}
        </span>
      </div>

      {bad.length > 0 && (
        <div className={css.error}>
          <p>{t.sources.bad(bad.length)}</p>
          <ul>
            {bad.map(b => (
              <li key={b.value}>
                <b>{b.value.slice(0, 60)}</b> — {b.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {pending.length > 0 && (
        <div className={css.resolveBox}>
          <p>
            <b>{batch.join(', ')}</b>
            {pending.length > batch.length && ` ${t.sources.resolveMore(pending.length - batch.length)}`}
          </p>
          <button
            ref={resolveButton}
            type="button"
            className={css.primary}
            disabled={!hasKey}
            aria-disabled={busy || undefined}
            onClick={resolve}
          >
            {busy ? t.sources.resolving : t.sources.resolveButton}
          </button>
          <span className={css.cost}>{hasKey ? '≈ $0.05' : t.sources.needKey}</span>
        </div>
      )}

      {names.length > 0 && (
        <ul ref={list} className={css.resolved}>
          {names.map(name => {
            const r = sources.resolved[name]
            if (r.status === 'not_found')
              return (
                <li key={name} data-name={name} data-state="missing">
                  <span className={css.name}>{name}</span>
                  <span className={css.what}>{t.sources.notFound}</span>
                  <button type="button" className="ghost" onClick={() => answer(name, null)}>
                    {t.sources.retry}
                    <span className="sr-only">: {name}</span>
                  </button>
                </li>
              )
            return (
              <li key={name} data-name={name} data-state={r.confirmed ? 'ok' : 'ask'}>
                <span className={css.name}>{name}</span>
                <span className={css.what}>
                  → {r.company} ·{' '}
                  <a href={r.url} target="_blank" rel="noopener noreferrer">
                    {r.url.replace('https://', '')}
                    <span aria-hidden="true"> ↗</span>
                  </a>
                </span>
                {r.confirmed ? (
                  <>
                    <span className={css.ok}>{t.sources.confirmed}</span>
                    <button type="button" className="ghost" onClick={() => answer(name, { ...r, confirmed: false })}>
                      {t.sources.change}
                      <span className="sr-only">: {name}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className={css.primary} onClick={() => answer(name, { ...r, confirmed: true })}>
                      {t.sources.yes}
                      <span className="sr-only">: {name}</span>
                    </button>
                    <button type="button" className="ghost" onClick={() => answer(name, { status: 'not_found' })}>
                      {t.sources.no}
                      <span className="sr-only">: {name}</span>
                    </button>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {error && (
        <p className={css.error} role="alert">
          {error}
        </p>
      )}
    </section>
  )
})

function BoardSwitch({
  board,
  sources,
  onChange,
}: {
  board: (typeof BOARDS)[number]
  sources: Sources
  onChange: (update: (current: Sources) => Sources) => void
}) {
  return (
    <label className={css.board}>
      <span className={css.mark} data-board={board.id}>
        <BoardLogo id={board.id} />
      </span>
      <span className={css.boardText}>
        <b>{board.label}</b>
        <small>{board.sub}</small>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={sources.boards[board.id]}
        aria-checked={sources.boards[board.id]}
        onChange={e => {
          const on = e.target.checked
          onChange(s => ({ ...s, boards: { ...s.boards, [board.id]: on } }))
        }}
      />
    </label>
  )
}
