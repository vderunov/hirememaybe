import { t } from '../i18n.ts'
import { parsePosted } from './dates.ts'

type SourceInput = { kind: 'url'; url: string; host: string } | { kind: 'name'; name: string } | { kind: 'bad'; reason: string }

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} .&'’-]{1,59}$/u
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/
const PRIVATE_HOST = /(^|\.)(localhost|localdomain|local|internal|intranet|lan|home|corp|test|example|invalid|arpa|onion)$/i
// The last label is a letter TLD or a punycode one: .укр is xn--j1amh after URL parsing.
const DOMAIN = /^([a-z\d]([a-z\d-]{0,61}[a-z\d])?\.)+([a-z]{2,63}|xn--[a-z\d-]{1,59})$/
// Query keys that only say where a click came from (DOU adds ?from=widget_company or ?from=rs). Kept, they make one
// vacancy look like two in the tracker. Keys a vacancy needs (gh_jid, id, vacancy) are not on this list.
const TRACKING =
  /^(utm_.*|from|ref|ref_?src|source|src|gh_src|lever-source|trk|refid|tracking_?id|gclid|fbclid|yclid|msclkid|mc_[ce]id|_hs[a-z]+)$/i

export function classifySource(raw: string): SourceInput {
  const value = raw.trim()
  if (!value) return { kind: 'bad', reason: t.validate.empty }
  if (value.length > 200) return { kind: 'bad', reason: t.validate.tooLong }

  // A bare IPv4 (192.168.0.1, with an optional port or path) is an address too: without this it has no letter TLD,
  // passes as a company name, and is never refused as an IP.
  const looksLikeUrl =
    /^[a-z][a-z\d+.-]*:/i.test(value) ||
    (!/\s/.test(value) && /\.[a-z]{2,}(\/|$)/i.test(value)) ||
    /^\d{1,3}(\.\d{1,3}){3}([:/]|$)/.test(value)
  if (!looksLikeUrl) return NAME.test(value) ? { kind: 'name', name: value } : { kind: 'bad', reason: t.validate.badName }

  const url = parseUrl(value)
  return typeof url === 'string' ? { kind: 'bad', reason: url } : { kind: 'url', ...url }
}

// Returns a normalized URL or the reason it is refused.
// keepQuery: vacancy links often need it (e.g. ?gh_jid=123); source pages do not.
export function parseUrl(value: string, { keepQuery = false } = {}) {
  if (value.length > 500) return t.validate.tooLong
  let url: URL
  try {
    // "host:8080" is a host with a port, not a scheme named "host".
    url = new URL(/^[a-z][a-z\d+.-]*:(?!\d)/i.test(value) ? value : `https://${value}`)
  } catch {
    return t.validate.badUrl
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return t.validate.protocol
  if (url.username || url.password) return t.validate.credentials
  if (url.port) return t.validate.port
  const host = url.hostname.toLowerCase()
  if (host.startsWith('[') || IPV4.test(host)) return t.validate.ip
  if (!DOMAIN.test(host)) return t.validate.domain
  if (PRIVATE_HOST.test(host)) return t.validate.private
  // Drop the fragment always and the query by default: tracking params are noise.
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')
  const query = keepQuery ? new URLSearchParams([...url.searchParams].filter(([k]) => !TRACKING.test(k))).toString() : ''
  // Long query strings can smuggle data out when the user clicks a saved link.
  if (query.length > 200 || path.length > 300) return t.validate.tooLong
  // Keep the scheme: rewriting http to https breaks links on sites that serve only http.
  return { url: `${url.protocol}//${host}${path}${query ? `?${query}` : ''}`, host }
}

// Over the cap: cut, drop the dangling dash or comma, and mark the cut with an ellipsis.
export function text(v: unknown, max: number) {
  const value = typeof v === 'string' ? v.trim() : ''
  if (!value) return null
  // By code points, so an emoji is never cut in half.
  const chars = [...value]
  if (chars.length <= max) return value
  return `${chars
    .slice(0, max - 1)
    .join('')
    .replace(/[\s,;:–—-]+$/, '')}…`
}

// A salary has a number in it. "$$$$ (range shown on Djinni)" or "competitive" is the model filling a gap, not data.
function salary(v: unknown) {
  const value = text(v, 60)
  return value && /\d/.test(value) ? value : null
}

// Words the model writes when a page does not name the employer. Matched as the whole name.
const NO_COMPANY = /^(n\/?a|none|null|unknown|anonymous|hidden|not (specified|shown|named|listed)|company|employer|[-—–?]+)$/i

// The employer as named, or '' when the page does not name one: a real vacancy without a company name is
// kept, but a placeholder is not shown as if it were a company. "Djinni (listing)" on djinni.co is the
// board standing in for the employer; a plain "Djinni" there is Djinni's own vacancy and stays.
function company(v: unknown, host: string) {
  const value = text(v, 80)
  if (!value || NO_COMPANY.test(value)) return ''
  const site = host.replace(/^(www|jobs)\./, '').split('.')[0]
  const bare = value
    .replace(/\s*\(.*\)\s*$/, '')
    .trim()
    .toLowerCase()
  return bare !== value.toLowerCase() && (bare === site || NO_COMPANY.test(bare)) ? '' : value
}

// One level per vacancy, so the badges are alike: models write "Middle", "middle+", "senior/lead" or "Strong Middle".
// The first level named wins ("junior/middle" is junior); anything else ("any", "C-level") shows no badge.
const LEVEL: Record<string, string> = { trainee: 'intern', mid: 'middle', head: 'lead' }
function seniority(value: unknown) {
  const word = text(value, 30)
    ?.toLowerCase()
    .match(/\b(intern|trainee|junior|middle|mid|senior|lead|principal|head)\b/)?.[1]
  return word ? (LEVEL[word] ?? word) : null
}

// One vacancy from the model or from an imported file: both are untrusted, so both go through the same caps.
// Null when the URL is refused or the title is missing.
export function sanitizeJob(raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>
  const parsed = typeof r.url === 'string' ? parseUrl(r.url, { keepQuery: true }) : 'no url'
  const title = text(r.title, 140)
  if (typeof parsed === 'string' || !title) return null
  return {
    url: parsed.url,
    host: parsed.host,
    title,
    company: company(r.company, parsed.host),
    location: text(r.location, 80),
    remote: typeof r.remote === 'boolean' ? r.remote : null,
    seniority: seniority(r.seniority),
    salary: salary(r.salary),
    postedAt: parsePosted(r.postedAt),
    matchScore: Math.max(0, Math.min(100, Math.round(Number(r.matchScore) || 0))),
    matchReason: text(r.matchReason, 400) ?? '',
  }
}
