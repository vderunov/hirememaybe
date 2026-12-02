import { memo, useEffect, useId, useRef, useState } from 'react'
import { LIMITS, type Profile, SENIORITY } from '../criteria.ts'
import { t } from '../i18n.ts'
import { ChipInput } from './ChipInput.tsx'
import css from './Criteria.module.css'

// fresh: the profile was just created or updated from a document; the card flashes once to show where it is.
// locked: a document is being read into the profile, so it cannot be edited or removed under it.
export const ProfileCard = memo(function ProfileCard({
  profile,
  fresh = false,
  locked = false,
  onChange,
  onRemove,
  onEditing,
}: {
  profile: Profile
  fresh?: boolean
  locked?: boolean
  onChange: (profile: Profile) => void
  onRemove: () => void
  onEditing?: (editing: boolean) => void
}) {
  const [editing, setEditing] = useState(false)
  // Removing loses the profile and every edit in it: the first press asks, the second removes.
  const [confirming, setConfirming] = useState(false)
  const [draft, setDraft] = useState(profile)
  // Edited as plain lines: a fact may contain commas, so a chip input would split it.
  const [facts, setFacts] = useState('')
  const id = useId()
  const editButton = useRef<HTMLButtonElement>(null)
  // The form and the view replace each other, so focus is moved by hand instead of falling to <body>.
  const close = () => {
    setEditing(false)
    requestAnimationFrame(() => editButton.current?.focus())
  }
  // Also on unmount, so a form closed by hiding the card does not stay reported as open.
  useEffect(() => {
    if (!editing) return
    onEditing?.(true)
    return () => onEditing?.(false)
  }, [editing, onEditing])

  if (!editing) {
    const { seniority } = profile
    const facts = [
      // "Senior · Senior QA Engineer": the level is left out when the title already names it.
      seniority && !new RegExp(`\\b${seniority}\\b`, 'i').test(profile.title) && seniority[0].toUpperCase() + seniority.slice(1),
      profile.title,
      profile.years != null && t.profile.years(profile.years),
      profile.location,
      profile.salary,
      ...profile.languages,
    ].filter(Boolean)

    return (
      <div className={css.profile} data-fresh={fresh}>
        <div className={css.profileHead}>
          <span className={css.badge}>{t.profile.badge}</span>
          <span className={css.from}>
            {t.profile.from} {profile.sources.map(s => t.profile.sources[s]).join(' + ')}
          </span>
          <span className="spacer" />
          <button
            ref={editButton}
            type="button"
            className="ghost"
            disabled={locked}
            onClick={() => {
              setDraft(profile)
              setFacts(profile.highlights.join('\n'))
              setEditing(true)
            }}
          >
            {t.profile.edit}
          </button>
          <button
            type="button"
            className={`ghost ${confirming ? css.sure : ''}`}
            onClick={() => (confirming ? onRemove() : setConfirming(true))}
            onBlur={() => setConfirming(false)}
            aria-label={confirming ? undefined : t.profile.remove}
            disabled={locked}
          >
            {confirming ? (
              <>
                {t.profile.sure} <span className="sr-only">{t.profile.sureHint}</span>
              </>
            ) : (
              '✕'
            )}
          </button>
        </div>
        <p className={css.facts}>{facts.join(' · ')}</p>
        {profile.skills.length > 0 && <p className={css.skills}>{profile.skills.join(', ')}</p>}
        {profile.highlights.length > 0 && (
          <ul className={css.highlights} aria-label={t.profile.highlights}>
            {profile.highlights.map(h => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        )}
        {profile.summary && <p className={css.summary}>{profile.summary}</p>}
      </div>
    )
  }

  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setDraft(d => ({ ...d, [key]: value }))

  return (
    <form
      className={`${css.profile} ${css.editing}`}
      onSubmit={e => {
        e.preventDefault()
        const highlights = [...new Set(facts.split('\n').map(f => f.trim().slice(0, LIMITS.highlightLength)))]
          .filter(Boolean)
          .slice(0, LIMITS.highlights)
        onChange({
          ...draft,
          title: draft.title.trim(),
          location: draft.location?.trim() || null,
          salary: draft.salary?.trim() || null,
          highlights,
        })
        close()
      }}
    >
      <div className={css.formGrid}>
        <label>
          <span className="lbl">{t.profile.title}</span>
          <input
            className={css.input}
            // biome-ignore lint/a11y/noAutofocus: the form opens on the user's own click, so focus goes where they asked
            autoFocus
            value={draft.title}
            maxLength={LIMITS.title}
            onChange={e => {
              set('title', e.target.value)
              // required lets a title of only spaces through, and it would be saved empty.
              e.target.setCustomValidity(e.target.value.trim() ? '' : t.profile.titleBlank)
            }}
            required
          />
        </label>
        <label>
          <span className="lbl">{t.profile.seniority}</span>
          <select
            value={draft.seniority ?? ''}
            onChange={e => set('seniority', (e.target.value || null) as Profile['seniority'])}
          >
            <option value="">—</option>
            {SENIORITY.map(s => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="lbl">{t.profile.yearsLabel}</span>
          <input
            className={css.input}
            type="number"
            min={0}
            max={LIMITS.years}
            value={draft.years ?? ''}
            onChange={e => set('years', e.target.value === '' ? null : Number(e.target.value))}
          />
        </label>
        <label>
          <span className="lbl">{t.profile.location}</span>
          <input
            className={css.input}
            value={draft.location ?? ''}
            maxLength={LIMITS.location}
            onChange={e => set('location', e.target.value)}
          />
        </label>
      </div>

      <label className="lbl" htmlFor={`${id}-skills`}>
        {t.profile.skills}
      </label>
      <ChipInput
        id={`${id}-skills`}
        values={draft.skills}
        onChange={v => set('skills', v)}
        max={LIMITS.skills}
        maxLength={LIMITS.skillLength}
      />

      <label className="lbl" htmlFor={`${id}-langs`} style={{ marginTop: 12 }}>
        {t.profile.languages}
      </label>
      <ChipInput
        id={`${id}-langs`}
        values={draft.languages}
        onChange={v => set('languages', v)}
        max={LIMITS.languages}
        maxLength={LIMITS.languageLength}
        placeholder="English B2"
      />

      <label className="lbl" htmlFor={`${id}-salary`} style={{ marginTop: 12 }}>
        {t.profile.salary}
      </label>
      <input
        id={`${id}-salary`}
        className={css.input}
        value={draft.salary ?? ''}
        maxLength={LIMITS.salary}
        placeholder={t.profile.salaryPlaceholder}
        onChange={e => set('salary', e.target.value)}
      />

      <label className="lbl" htmlFor={`${id}-summary`} style={{ marginTop: 12 }}>
        {t.profile.summary}
      </label>
      <textarea
        id={`${id}-summary`}
        className={css.input}
        rows={3}
        maxLength={LIMITS.summary}
        value={draft.summary}
        onChange={e => set('summary', e.target.value)}
      />

      <label className="lbl" htmlFor={`${id}-facts`} style={{ marginTop: 12 }}>
        {t.profile.highlights}
      </label>
      <textarea
        id={`${id}-facts`}
        className={css.input}
        rows={4}
        value={facts}
        aria-describedby={`${id}-facts-hint`}
        onChange={e => setFacts(e.target.value)}
      />
      <p id={`${id}-facts-hint`} className={css.counter}>
        {t.profile.highlightsHint}
      </p>

      <div className="row" style={{ marginTop: 12 }}>
        <span className="spacer" />
        <button type="button" className="ghost" onClick={close}>
          {t.profile.cancel}
        </button>
        <button type="submit" className={css.primary}>
          {t.profile.save}
        </button>
      </div>
    </form>
  )
})
