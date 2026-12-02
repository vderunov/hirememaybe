import { useId, useState } from 'react'
import type { ProfileInput } from '../agent/profile.ts'
import { LIMITS } from '../criteria.ts'
import { t } from '../i18n.ts'
import css from './Criteria.module.css'
import { PdfDrop } from './PdfDrop.tsx'

// linkedin.com/in/me opens the profile of whoever is signed in, so the user never types their URL.
const OWN_PROFILE = 'https://www.linkedin.com/in/me/'
const MIN_TEXT = 200
// Kept for the browser tab: the block unmounts when LinkedIn mode is turned off, and the paste should not go with it.
const TEXT_KEY = 'hmm:v1:linkedinText'

// LinkedIn shows full profiles only to logged-in users, and we never ask for LinkedIn credentials.
// So the user opens their own profile in their own browser and hands us a PDF or the copied text.
export function LinkedInBlock({
  busy,
  again,
  disabled,
  needKey,
  onInput,
  onError,
}: {
  busy: boolean
  again: boolean // a LinkedIn PDF was read before
  needKey: boolean
  disabled: boolean
  onInput: (input: ProfileInput) => void
  onError: (message: string) => void
}) {
  const [tab, setTab] = useState<'pdf' | 'paste'>('pdf')
  const [text, setText] = useState(() => {
    try {
      return sessionStorage.getItem(TEXT_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const id = useId()
  const short = text.trim().length < MIN_TEXT

  return (
    <div>
      <span className="lbl">{t.linkedin.label}</span>
      <fieldset className={css.minitabs} aria-label={t.linkedin.tabsLabel}>
        <button type="button" aria-pressed={tab === 'pdf'} onClick={() => setTab('pdf')}>
          {t.linkedin.tabPdf}
        </button>
        <button type="button" aria-pressed={tab === 'paste'} onClick={() => setTab('paste')}>
          {t.linkedin.tabPaste}
        </button>
      </fieldset>

      <ol className={css.steps}>
        <li>
          <a className={css.liOpen} href={OWN_PROFILE} target="_blank" rel="noopener noreferrer">
            <span className={css.liMark} aria-hidden="true">
              in
            </span>
            {t.linkedin.open}
          </a>
        </li>
        <li>
          {/* One flex item, so the words and keys wrap as text instead of squeezing into columns. */}
          <span>
            {tab === 'pdf' ? (
              <>
                {t.linkedin.press} <kbd lang="en">{t.linkedin.resources}</kbd> → <kbd lang="en">{t.linkedin.savePdf}</kbd>
              </>
            ) : (
              <>
                <kbd>Ctrl/⌘ A</kbd> → <kbd>Ctrl/⌘ C</kbd> → {t.linkedin.pasteHere}
              </>
            )}
          </span>
        </li>
      </ol>

      {tab === 'pdf' ? (
        <PdfDrop
          needKey={needKey}
          label={again ? t.linkedin.pdfDropAgain : t.linkedin.pdfDrop}
          busy={busy}
          disabled={disabled}
          onError={onError}
          onPdf={pdf => onInput({ source: 'linkedin', pdf })}
        />
      ) : (
        <>
          <textarea
            className={css.input}
            rows={5}
            maxLength={LIMITS.linkedinText}
            value={text}
            onChange={e => {
              setText(e.target.value)
              try {
                sessionStorage.setItem(TEXT_KEY, e.target.value)
              } catch {
                // Blocked or full storage: the paste lives until the block unmounts.
              }
            }}
            placeholder={t.linkedin.pastePlaceholder}
            aria-label={t.linkedin.pasteLabel}
            aria-describedby={`${id}-count`}
          />
          <div className="row" style={{ marginTop: 10 }}>
            <span id={`${id}-count`} className={css.counter}>
              {text.trim().length.toLocaleString(t.locale)} / {LIMITS.linkedinText.toLocaleString(t.locale)}
              {short && ` · ${t.linkedin.minChars(MIN_TEXT)}`}
            </span>
            <span className="spacer" />
            <button
              type="button"
              className={css.primary}
              disabled={needKey || short}
              aria-disabled={disabled || busy}
              onClick={() => {
                if (!disabled && !busy) onInput({ source: 'linkedin', text: text.trim() })
              }}
            >
              {busy ? t.linkedin.reading : t.linkedin.read}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
