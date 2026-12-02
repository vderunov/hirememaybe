import { memo, useId } from 'react'
import { t } from '../i18n.ts'
import { approx, formatUsd } from '../lib/cost.ts'
import { shortDate } from '../lib/dates.ts'
import { resetSpend, useSpend } from '../spend.ts'
import css from './SpendPill.module.css'

// The header counter of what the user's keys spent here; hidden until the first paid call.
export const SpendPill = memo(function SpendPill({ className = '' }: { className?: string }) {
  const spend = useSpend()
  const id = useId()
  if (!spend.since) return null
  const amount = spend.usd === 0 ? '$0' : approx(formatUsd(spend.usd))

  return (
    <>
      <button type="button" className={`${css.pill} ${className}`} popoverTarget={`${id}-spend`} title={t.spend.label}>
        <span className="sr-only">{t.spend.label}: </span>
        {amount}
      </button>
      <div id={`${id}-spend`} className={css.pop} popover="auto">
        <p className={css.since}>{t.spend.since(shortDate(spend.since, t.locale))}</p>
        <p className={css.total}>{amount}</p>
        <p className="note">{t.spend.note}</p>
        <button type="button" className="ghost" onClick={resetSpend}>
          {t.spend.reset}
        </button>
      </div>
    </>
  )
})
