import { memo, useId, useState } from 'react'
import { t } from '../i18n.ts'
import { MODELS, type ModelId } from '../settings.ts'
import css from './ApiKeyCard.module.css'
import { Icon } from './Icon.tsx'

export type KeyStatus = { kind: 'empty' | 'unchecked' | 'checking' | 'ok' } | { kind: 'error'; message: string }

export const ApiKeyCard = memo(function ApiKeyCard({
  apiKey,
  remember,
  model,
  status,
  onKey,
  onRemember,
  onModel,
  onCheck,
  onForget,
}: {
  apiKey: string
  remember: boolean
  model: ModelId
  status: KeyStatus
  onKey: (apiKey: string) => void
  onRemember: (remember: boolean) => void
  onModel: (model: ModelId) => void
  onCheck: () => void
  onForget: () => void
}) {
  const [visible, setVisible] = useState(false)
  // A cleared key hides the field again, so the next key pasted in is not shown in clear text.
  if (!apiKey && visible) setVisible(false)
  const id = useId()
  const looksWrong = apiKey !== '' && !apiKey.startsWith('sk-ant-')

  return (
    <section className="card" aria-labelledby={`${id}-title`} data-step="key">
      <div className="step">
        <span className="n">01</span>
        <div>
          <h2 id={`${id}-title`}>{t.key.title}</h2>
          <p>{t.key.stored}</p>
        </div>
      </div>

      <label className="lbl" htmlFor={`${id}-key`}>
        API key
      </label>
      <form
        className={`field ${status.kind === 'error' ? css.bad : ''} ${status.kind === 'ok' ? css.good : ''}`}
        onSubmit={e => {
          e.preventDefault()
          if (status.kind !== 'checking') onCheck()
        }}
      >
        <input
          id={`${id}-key`}
          type={visible ? 'text' : 'password'}
          value={apiKey}
          onChange={e => onKey(e.target.value.trim())}
          placeholder="sk-ant-…"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${id}-status`}
          aria-invalid={status.kind === 'error'}
        />
        <button type="button" className="ghost" onClick={() => setVisible(v => !v)} disabled={!apiKey}>
          {visible ? t.key.hide : t.key.show}
        </button>
        {/* aria-disabled while checking: a disabled button would drop the keyboard focus it holds. */}
        <button type="submit" className="ghost" disabled={!apiKey} aria-disabled={status.kind === 'checking' || undefined}>
          {status.kind === 'checking' ? t.key.checking : t.key.check}
        </button>
      </form>

      <p id={`${id}-status`} className={css.status} role="status" data-kind={status.kind}>
        {status.kind === 'ok' && t.key.works}
        {status.kind === 'error' && status.message}
        {status.kind === 'unchecked' && (looksWrong ? t.key.looksWrong : '')}
      </p>

      <div className="row">
        <label className="check">
          <input type="checkbox" checked={remember} onChange={e => onRemember(e.target.checked)} />
          {t.key.remember}
        </label>
        {apiKey && (
          <button
            type="button"
            className={css.link}
            onClick={() => {
              onForget()
              document.getElementById(`${id}-key`)?.focus()
            }}
          >
            {t.key.forget}
          </button>
        )}
        <span className="spacer" />
        <label className="check">
          {t.key.model}
          <select value={model} onChange={e => onModel(e.target.value as ModelId)}>
            {MODELS.map(m => (
              <option key={m.id} value={m.id}>
                {m.label} — {t.models[m.note]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="note">
        <Icon name="lock" /> {t.key.privacy} ·{' '}
        <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">
          {t.key.createKey}
        </a>
      </p>
    </section>
  )
})
