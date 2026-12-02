import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n.ts'
import css from './ChipInput.module.css'

// Enter adds a chip; pasting a list separated by newlines, commas or semicolons adds them all.
// With reorder, chips can be dragged (mouse or touch), or moved with Alt+Left/Right on their remove button.
export function ChipInput({
  id,
  values,
  onChange,
  max,
  maxLength,
  placeholder,
  describe,
  restFrom,
  restTitle,
  reorder = false,
  sameAs = value => value.toLowerCase(),
}: {
  id: string
  values: string[]
  onChange: (values: string[]) => void
  max: number
  maxLength: number
  placeholder?: string
  describe?: (value: string) => { label: string; tag: string; tone: 'url' | 'name' | 'bad'; title?: string }
  // Chips from this index on are shown muted, with restTitle as their tooltip.
  restFrom?: number
  restTitle?: string
  reorder?: boolean
  // What makes two values the same chip; case-insensitive text by default.
  sameAs?: (value: string) => string
}) {
  const [draft, setDraft] = useState('')
  // A skipped value is shown to everyone; a removal is only announced to screen readers.
  const [note, setNote] = useState({ text: '', shown: false })
  const full = values.length >= max
  const box = useRef<HTMLDivElement>(null)
  // The chip being dragged and where it started, so a plain click is not announced as a move.
  const [drag, setDrag] = useState<{ value: string; from: number } | null>(null)
  const dragged = drag?.value

  const move = (value: string, to: number) => {
    const from = values.indexOf(value)
    if (from < 0 || to < 0 || to >= values.length || to === from) return
    const next = values.filter(v => v !== value)
    next.splice(to, 0, value)
    onChange(next)
  }

  // Listen on window, not on the chip: moving chips in the DOM drops pointer capture, and then the
  // release lands on whatever element is under the finger.
  useEffect(() => {
    if (!drag) return
    const over = (e: PointerEvent) => {
      const list = box.current
      const chip = document.elementFromPoint(e.clientX, e.clientY)?.closest(`.${css.chip}`)
      if (list && chip?.parentElement === list) move(drag.value, [...list.children].indexOf(chip))
    }
    const up = () => {
      const at = values.indexOf(drag.value)
      if (at !== drag.from) setNote({ text: t.chip.moved(drag.value, at + 1, values.length), shown: false })
      setDrag(null)
    }
    const cancel = () => setDrag(null)
    window.addEventListener('pointermove', over)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', over)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
  })

  // Returns the over-long values, so they stay in the field to be shortened instead of being lost.
  const add = (raw: string) => {
    const next = [...values]
    const tooLong: string[] = []
    let skipped = ''
    for (const part of raw.split(/[\n,;]+/)) {
      const value = part.trim()
      if (!value) continue
      if (next.length >= max) skipped = t.chip.full(max)
      else if (value.length > maxLength) {
        skipped = t.chip.tooLong(maxLength)
        tooLong.push(value)
      } else if (next.some(v => sameAs(v) === sameAs(value))) skipped = t.chip.duplicate(value)
      else next.push(value)
    }
    setNote({ text: skipped, shown: skipped !== '' })
    if (next.length > values.length) onChange(next)
    return tooLong.join(', ')
  }

  const remove = (value: string) => {
    setNote({ text: t.chip.removed(value), shown: false })
    onChange(values.filter(v => v !== value))
  }

  return (
    <>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: a mouse shortcut to the input, which is itself keyboard-reachable */}
      <div ref={box} className={css.chips} onClick={e => e.target === e.currentTarget && document.getElementById(id)?.focus()}>
        {values.map((value, i) => {
          const d = describe?.(value)
          const rest = restFrom !== undefined && i >= restFrom
          return (
            <span
              key={value}
              className={css.chip}
              data-tone={d?.tone}
              data-rest={rest || undefined}
              data-reorder={reorder || undefined}
              data-dragged={dragged === value || undefined}
              title={d?.title ?? (rest ? restTitle : reorder ? t.chip.drag : undefined)}
              onPointerDown={e => {
                if (!reorder || e.button !== 0 || (e.target as Element).closest('button')) return
                setDrag({ value, from: i })
              }}
            >
              {d && <i>{d.tag}</i>}
              {d?.label ?? value}
              <button
                type="button"
                aria-label={t.chip.remove(value)}
                aria-keyshortcuts={reorder ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
                onKeyDown={e => {
                  if (!reorder || !e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                  e.preventDefault()
                  const to = i + (e.key === 'ArrowLeft' ? -1 : 1)
                  if (to < 0 || to >= values.length) return
                  move(value, to)
                  setNote({ text: t.chip.moved(value, to + 1, values.length), shown: false })
                }}
                onClick={() => {
                  remove(value)
                  document.getElementById(id)?.focus()
                }}
              >
                ×
              </button>
            </span>
          )
        })}
        <input
          id={id}
          value={draft}
          readOnly={full}
          placeholder={full ? t.chip.full(max) : values.length ? '' : placeholder}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            // Enter that confirms an IME composition belongs to the IME.
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              // Never submits the surrounding form, even with nothing typed.
              e.preventDefault()
              if (draft.trim()) setDraft(add(draft))
            }
            if (e.key === 'Backspace' && !draft && values.length) remove(values[values.length - 1])
          }}
          onBlur={() => {
            setDraft(draft.trim() ? add(draft) : '')
          }}
          onPaste={e => {
            const text = e.clipboardData.getData('text')
            if (/[\n,;]/.test(text)) {
              e.preventDefault()
              // The pasted list joins what is already typed, at the caret.
              // Not setRangeText: a text input's value drops the newlines the list is split on.
              // A text input always has a selection, so neither end is null.
              const { selectionStart, selectionEnd } = e.currentTarget
              setDraft(add(draft.slice(0, selectionStart as number) + text + draft.slice(selectionEnd as number)))
            }
          }}
        />
      </div>
      <p className={note.shown ? css.note : 'sr-only'} role="status">
        {note.text}
      </p>
    </>
  )
}
