import { useState } from 'react'
import { LIMITS } from '../criteria.ts'
import { t } from '../i18n.ts'
import css from './Criteria.module.css'

async function readPdf(file: File) {
  if (file.size > LIMITS.pdfBytes) throw new Error(t.pdf.tooBig)
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Error(t.pdf.notPdf)
  if (bytes.toBase64) return bytes.toBase64()
  // Browsers without Uint8Array.prototype.toBase64: btoa over a binary string, built in chunks to stay
  // under the argument limit of String.fromCharCode.
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export function PdfDrop({
  label,
  busy,
  disabled,
  needKey,
  onPdf,
  onError,
}: {
  label: string
  busy: boolean
  disabled: boolean
  needKey: boolean
  onPdf: (base64: string) => void
  onError: (message: string) => void
}) {
  const [over, setOver] = useState(false)

  const take = async (file: File | undefined) => {
    if (!file) return
    // The picker still opens while disabled (the input keeps its focus): say why the file is not taken.
    if (disabled) return onError(t.pdf.wait)
    try {
      onPdf(await readPdf(file))
    } catch (error) {
      onError(error instanceof Error ? error.message : t.pdf.unreadable)
    }
  }

  return (
    <label
      className={css.drop}
      data-over={over}
      aria-disabled={disabled}
      onDragOver={e => {
        // Prevented even while disabled: otherwise the browser opens the dropped PDF in place of the app.
        e.preventDefault()
        if (!disabled) setOver(true)
      }}
      onDragLeave={e => {
        // Moving onto the zone's own text is not leaving it.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={e => {
        e.preventDefault()
        setOver(false)
        take(e.dataTransfer.files[0])
      }}
    >
      <input
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        disabled={needKey}
        aria-disabled={disabled}
        onChange={e => {
          take(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <span className="sr-only" role="status">
        {busy ? t.pdf.reading : ''}
      </span>
      {busy ? (
        <span className={css.busy} aria-hidden="true">
          {t.pdf.reading}
        </span>
      ) : needKey ? (
        <span>{t.pdf.needKey}</span>
      ) : (
        <>
          <strong>{label}</strong>
          {t.pdf.orPick}
        </>
      )}
    </label>
  )
}
