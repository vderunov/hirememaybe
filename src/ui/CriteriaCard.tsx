import { memo, useCallback, useId, useState } from 'react'
import type { ProfileInput } from '../agent/profile.ts'
import { type Criteria, LIMITS, MODES, type Mode, type Profile } from '../criteria.ts'
import { t } from '../i18n.ts'
import { providerFor } from '../providers/load.ts'
import { ChipInput } from './ChipInput.tsx'
import css from './Criteria.module.css'
import { LinkedInBlock } from './LinkedInBlock.tsx'
import { PdfDrop } from './PdfDrop.tsx'
import { ProfileCard } from './ProfileCard.tsx'

// Roles first, grouped by field (engineering, design, marketing and sales, analytics), then stack, then level and format.
// Each role is one board query, so two-word roles stay whole: "Data Analyst", not "Data" and "Analyst".
const PRESETS = [
  'Frontend',
  'Backend',
  'Mobile',
  'QA',
  'DevOps',
  'Data Science',
  'Product Manager',
  'UI/UX',
  'Product Designer',
  'Graphic Designer',
  'Marketing',
  'Performance Marketing',
  'SMM',
  'SEO',
  'Sales',
  'Data Analyst',
  'Business Analyst',
  'BI Analyst',
  'Python',
  'Java',
  'React',
  'Middle',
  'Senior',
  'Remote',
]

// Words that name a whole field. The boards search them as text and return every vacancy that mentions them, and
// none has a board category (roles that do, such as HR or QA, open the category instead): the agent would spend
// its pages on unrelated jobs. Each gets narrower roles to pick from, two-word ones whole, as the presets.
const BROAD: Record<string, string[]> = {
  analyst: ['Data Analyst', 'Business Analyst', 'BI Analyst'],
  аналітик: ['Data Analyst', 'Business Analyst', 'BI Analyst'],
  designer: ['UI/UX', 'Product Designer', 'Graphic Designer'],
  design: ['UI/UX', 'Product Designer', 'Graphic Designer'],
  дизайнер: ['UI/UX', 'Product Designer', 'Graphic Designer'],
  manager: ['Product Manager', 'Project Manager', 'Account Manager'],
  менеджер: ['Product Manager', 'Project Manager', 'Account Manager'],
  developer: ['Frontend', 'Backend', 'Fullstack', 'Mobile'],
  engineer: ['Frontend', 'Backend', 'Fullstack', 'Mobile'],
  programmer: ['Frontend', 'Backend', 'Fullstack', 'Mobile'],
  розробник: ['Frontend', 'Backend', 'Fullstack', 'Mobile'],
  програміст: ['Frontend', 'Backend', 'Fullstack', 'Mobile'],
  data: ['Data Analyst', 'Data Engineer', 'Data Science'],
}

export const CriteriaCard = memo(function CriteriaCard({
  criteria,
  onChange,
  hasKey,
  getKey,
  model,
  onKeyWorks,
}: {
  criteria: Criteria
  onChange: (patch: Partial<Criteria>) => void
  hasKey: boolean
  // Read when the request starts: the key itself as a prop would re-render the card on every keystroke.
  getKey: () => string
  model: string
  // A document read proves the key works.
  onKeyWorks: () => void
}) {
  const [busy, setBusy] = useState<'resume' | 'linkedin' | null>(null)
  // Shown under the block it came from, not at the end of the card.
  const [error, setError] = useState<{ source: ProfileInput['source']; text: string } | null>(null)
  // The profile form is open: a read now would be merged into the profile the form is about to overwrite.
  const [editing, setEditing] = useState(false)
  // What the last successful read did, shown under the drop zone and as a flash on the profile card.
  const [done, setDone] = useState<{ source: ProfileInput['source']; kind: DoneKind; added: number; at: number } | null>(null)
  const id = useId()
  const on = (mode: Mode) => criteria.modes.includes(mode)
  // Stable, so typing elsewhere in the card does not re-render the profile.
  // After an edit or a removal, "a new profile is ready, your edits are gone" no longer describes what is on screen.
  const changeProfile = useCallback(
    (profile: Profile) => {
      onChange({ profile })
      setDone(null)
    },
    [onChange],
  )
  const removeProfile = useCallback(() => {
    onChange({ profile: null })
    setDone(null)
    document.getElementById(`${id}-title`)?.focus()
  }, [onChange, id])

  const read = async (input: ProfileInput) => {
    setBusy(input.source)
    setError(null)
    setDone(null)
    try {
      const previous = criteria.profile
      // A profile built only from a resume has nothing but that resume in it, so a new resume replaces it:
      // a merge would keep skills and facts from the old file. With LinkedIn in it, the facts are mixed, so merge.
      const replace = input.source === 'resume' && previous?.sources.join() === 'resume'
      const { extractProfile } = await providerFor(model)
      const result = await extractProfile(getKey(), model, input, replace ? null : previous)
      if (result.ok) {
        const before = new Set((previous?.skills ?? []).map(s => s.toLowerCase()))
        const added = result.profile.skills.filter(s => !before.has(s.toLowerCase())).length
        const kind = !previous ? 'created' : replace ? 'replaced' : 'updated'
        setDone({ source: input.source, kind, added, at: Date.now() })
        onChange({ profile: result.profile })
        onKeyWorks()
      } else setError({ source: input.source, text: result.message })
    } catch {
      setError({ source: input.source, text: t.moduleFailed })
    } finally {
      setBusy(null)
    }
  }

  const docProps = (source: ProfileInput['source']) => ({
    disabled: !hasKey || busy !== null || editing,
    needKey: !hasKey,
    onError: (message: string) => {
      setError({ source, text: message })
      setDone(null)
    },
  })

  return (
    <section className="card" aria-labelledby={`${id}-title`} data-step="criteria">
      <div className="step">
        <span className="n">03</span>
        <div>
          <h2 id={`${id}-title`} tabIndex={-1}>
            {t.criteria.title}
          </h2>
        </div>
      </div>

      <fieldset className={css.seg} aria-label={t.criteria.modesLabel}>
        <span id={`${id}-keep-one`} className="sr-only">
          {t.criteria.keepOneMode}
        </span>
        {MODES.map(mode => (
          <button
            key={mode.id}
            type="button"
            aria-pressed={on(mode.id)}
            aria-disabled={on(mode.id) && criteria.modes.length === 1}
            aria-describedby={on(mode.id) && criteria.modes.length === 1 ? `${id}-keep-one` : undefined}
            onClick={() => {
              // Keep at least one way to describe the search.
              if (on(mode.id) && criteria.modes.length === 1) return
              onChange({ modes: on(mode.id) ? criteria.modes.filter(m => m !== mode.id) : [...criteria.modes, mode.id] })
            }}
          >
            {mode.label}
          </button>
        ))}
      </fieldset>

      {criteria.profile && (on('resume') || on('linkedin')) && (
        <ProfileCard
          key={done?.at}
          fresh={done !== null}
          locked={busy !== null}
          onEditing={setEditing}
          profile={criteria.profile}
          onChange={changeProfile}
          onRemove={removeProfile}
        />
      )}

      {on('keywords') && (
        <div className={css.block}>
          <label className="lbl" htmlFor={`${id}-kw`}>
            {t.criteria.keywords}
          </label>
          <ChipInput
            id={`${id}-kw`}
            values={criteria.keywords}
            onChange={keywords => onChange({ keywords })}
            max={LIMITS.keywords}
            maxLength={LIMITS.keywordLength}
            placeholder={t.criteria.keywordsPlaceholder}
            restFrom={LIMITS.searchKeywords}
            restTitle={t.criteria.keywordRest}
            reorder
          />
          {criteria.keywords.length > LIMITS.searchKeywords && (
            <p className="note">{t.criteria.keywordsSearchFirst(LIMITS.searchKeywords)}</p>
          )}
          {criteria.keywords.map(word => {
            const narrower = BROAD[word.trim().toLowerCase()]?.filter(
              n => !criteria.keywords.some(k => k.toLowerCase() === n.toLowerCase()),
            )
            return narrower?.length ? (
              <p key={word} className={`note ${css.broad}`}>
                {t.criteria.broad(word)}{' '}
                {narrower.map(n => (
                  // Replaces the broad word where it stood: keeping it would bring the unrelated jobs back.
                  <button
                    key={n}
                    type="button"
                    className={css.preset}
                    aria-label={t.criteria.replaceWith(word, n)}
                    onClick={() => {
                      onChange({ keywords: criteria.keywords.map(k => (k === word ? n : k)) })
                      document.getElementById(`${id}-kw`)?.focus()
                    }}
                  >
                    {n}
                  </button>
                ))}
              </p>
            ) : null
          })}
          {/* At the limit a preset could not be added, so none are offered. */}
          {criteria.keywords.length < LIMITS.keywords && (
            <div className={css.presets}>
              {PRESETS.filter(p => !criteria.keywords.some(k => k.toLowerCase() === p.toLowerCase())).map(p => (
                <button
                  key={p}
                  type="button"
                  className={css.preset}
                  onClick={() => {
                    onChange({ keywords: [...criteria.keywords, p] })
                    document.getElementById(`${id}-kw`)?.focus()
                  }}
                >
                  + {p}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {on('resume') && (
        <div className={css.block}>
          <span className="lbl">{t.criteria.resume}</span>
          <PdfDrop
            label={criteria.profile?.sources.includes('resume') ? t.criteria.resumeNew : t.criteria.resumeDrop}
            busy={busy === 'resume'}
            onPdf={pdf => read({ source: 'resume', pdf })}
            {...docProps('resume')}
          />
          <Done done={done?.source === 'resume' ? done : null} />
          {error?.source === 'resume' && <DocError text={error.text} />}
          <p className="note">{t.criteria.resumeNote}</p>
        </div>
      )}

      {on('linkedin') && (
        <div className={css.block}>
          <LinkedInBlock
            busy={busy === 'linkedin'}
            again={criteria.profile?.sources.includes('linkedin') ?? false}
            onInput={read}
            {...docProps('linkedin')}
          />
          <Done done={done?.source === 'linkedin' ? done : null} />
          {error?.source === 'linkedin' && <DocError text={error.text} />}
        </div>
      )}

      {on('prompt') && (
        <div className={css.block}>
          <label className="lbl" htmlFor={`${id}-ask`}>
            {t.criteria.prompt}
          </label>
          <textarea
            id={`${id}-ask`}
            className={css.input}
            rows={3}
            maxLength={LIMITS.prompt}
            value={criteria.prompt}
            onChange={e => onChange({ prompt: e.target.value })}
            placeholder={t.criteria.promptPlaceholder}
          />
        </div>
      )}
    </section>
  )
})

function DocError({ text }: { text: string }) {
  return (
    <p className={css.error} role="alert">
      {text}
    </p>
  )
}

// Always mounted: a status region that appears together with its text is often not announced.
type DoneKind = 'created' | 'replaced' | 'updated'

function Done({ done }: { done: { source: ProfileInput['source']; kind: DoneKind; added: number } | null }) {
  return (
    <p className={done ? css.done : undefined} role="status">
      {done &&
        (done.kind === 'created'
          ? t.criteria.profileCreated(t.criteria.fromSource[done.source])
          : done.kind === 'replaced'
            ? t.criteria.profileReplaced(t.criteria.fromSource[done.source])
            : t.criteria.profileUpdated(t.criteria.fromSource[done.source], done.added))}
    </p>
  )
}
