const DAY = 24 * 60 * 60 * 1000

// Building an Intl formatter costs far more than using one, and the tracker formats dates for every row.
function perLocale<T>(make: (locale: string) => T) {
  const made = new Map<string, T>()
  return (locale: string) => {
    let formatter = made.get(locale)
    if (!formatter) {
      formatter = make(locale)
      made.set(locale, formatter)
    }
    return formatter
  }
}

const relative = perLocale(locale => new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }))
const fullDate = perLocale(locale => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }))
const dayMonth = perLocale(locale => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }))

export const shortDate = (iso: string, locale: string) => dayMonth(locale).format(new Date(iso))

// YYYY-MM-DD of the user's own calendar day: toISOString() gives the UTC day, which after local midnight
// east of Greenwich is still yesterday.
export function localDay(date: string | Date) {
  const d = new Date(date)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Whole days from a calendar date to today, by calendar day rather than by hours.
export function daysAgo(date: string, now = new Date()) {
  const [y, m, d] = date.split('-').map(Number)
  return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / DAY)
}

// A publication date from the model or an imported file: a real YYYY-MM-DD between 2000 and today
// (one day of slack for time zones), or null.
export function parsePosted(value: unknown, now = new Date()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null
  if (y < 2000 || daysAgo(value, now) < -1) return null
  return value
}

export function postedWhen(date: string, locale: string, now = new Date()) {
  const days = Math.max(0, daysAgo(date, now))
  if (days <= 31) return relative(locale).format(-days, 'day')
  return fullDate(locale).format(new Date(`${date}T00:00:00`))
}

export const freshness = (date: string, now = new Date()) => {
  const days = daysAgo(date, now)
  return days <= 7 ? 'fresh' : days > 30 ? 'old' : 'normal'
}
