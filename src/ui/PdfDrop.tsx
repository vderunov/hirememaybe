import { useState } from 'react'
import { LIMITS } from '../criteria.ts'
import { t } from '../i18n.ts'
import css from './Criteria.module.css'

async function readPdf(file: File) {
  if (file.size > LIMITS.pdfBytes) throw new Error(t.pdf.tooBig)
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Error(t.pdf.notPdf)
  return bytes.toBase64()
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
    if (!file || disabled) return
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
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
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
