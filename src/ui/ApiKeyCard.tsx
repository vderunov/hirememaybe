import { memo, useId, useState } from 'react'
import { t } from '../i18n.ts'
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from '../providers/registry.ts'
import { MODELS, type ModelId, providerOf, providerOfKey } from '../settings.ts'
import css from './ApiKeyCard.module.css'
import { Icon } from './Icon.tsx'
import { ProviderLogo } from './Logos.tsx'

export type KeyStatus = { kind: 'empty' | 'unchecked' | 'checking' | 'ok' } | { kind: 'error'; message: string }

export const ApiKeyCard = memo(function ApiKeyCard({
  apiKey,
  remember,
  model,
  status,
  onKey,
  onRemember,
  onModel,
  onProvider,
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
  // With a key: the key pasted here belongs to that provider, so it moves along.
  onProvider: (provider: ProviderId, key?: string) => void
  onCheck: () => void
  onForget: () => void
}) {
  const [visible, setVisible] = useState(false)
  // A cleared key hides the field again, so the next key pasted in is not shown in clear text.
  if (!apiKey && visible) setVisible(false)
  const id = useId()
  const provider = providerOf(model)
  const info = PROVIDERS[provider]
  // A key that matches another provider better: offer to switch rather than switching under the user.
  const keyProvider = apiKey ? providerOfKey(apiKey) : provider
  const other = keyProvider !== provider && keyProvider !== null ? keyProvider : null
  const looksWrong = keyProvider === null

  return (
    <section className="card" aria-labelledby={`${id}-title`} data-step="key">
      <div className="step">
        <span className="n">01</span>
        <div>
          <h2 id={`${id}-title`}>{t.key.title}</h2>
          <p>{t.key.stored}</p>
        </div>
      </div>

      <fieldset className={css.providers} aria-label={t.key.provider}>
        {PROVIDER_IDS.map(p => (
          <button key={p} type="button" aria-pressed={p === provider} onClick={() => p !== provider && onProvider(p)}>
            <ProviderLogo id={p} />
            {PROVIDERS[p].label}
          </button>
        ))}
      </fieldset>

      <label className="lbl" htmlFor={`${id}-key`}>
        {t.key.label(info.label)}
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
          placeholder={`${info.keyPrefix}…`}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${id}-status`}
          aria-invalid={status.kind === 'error'}
        />
        <button type="button" className="ghost" onClick={() => setVisible(v => !v)} disabled={!apiKey}>
          {visible ? t.key.hide : t.key.show}
        </button>
        {/* aria-disabled while checking: a disabled button would drop the keyboard focus it holds. */}
        <button
          type="submit"
          className="ghost"
          disabled={!apiKey || other !== null}
          aria-disabled={status.kind === 'checking' || undefined}
        >
          {status.kind === 'checking' ? t.key.checking : t.key.check}
        </button>
      </form>

      <p id={`${id}-status`} className={css.status} role="status" data-kind={status.kind}>
        {status.kind === 'ok' && t.key.works}
        {status.kind === 'error' && status.message}
        {status.kind === 'unchecked' && looksWrong && t.key.looksWrong(info.label, info.keyPrefix)}
        {status.kind !== 'checking' && other && (
          <>
            {/* The leading space keeps it apart from a message before it. */}
            {` ${t.key.looksLike(PROVIDERS[other].label)} `}
            <button type="button" className={css.link} onClick={() => onProvider(other, apiKey)}>
              {t.key.switchTo(PROVIDERS[other].label)}
            </button>
          </>
        )}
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
        <label className={`check ${css.model}`}>
          {t.key.model}
          <select value={model} onChange={e => onModel(e.target.value as ModelId)}>
            {MODELS.filter(m => m.provider === provider).map(m => (
              <option key={m.id} value={m.id}>
                {m.label} — {t.models[m.note]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!info.readsPages && <p className="note">{t.key.pagesHidden(info.label)}</p>}
      <p className="note">
        <Icon name="lock" /> {t.key.privacy(info.host)} ·{' '}
        <a href={info.keysUrl} target="_blank" rel="noopener noreferrer">
          {t.key.createKey}
        </a>
      </p>
    </section>
  )
})
