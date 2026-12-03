import { t } from '../i18n.ts'
import { estimateCost, type Usage } from '../lib/cost.ts'
import { plainText } from '../lib/text.ts'
import { parseUrl, sanitizeJob } from '../lib/validate.ts'
import { modelInfo } from '../settings.ts'
import { onTarget } from '../sources.ts'

// The search agent, whichever provider runs it.

export type Job = {
  url: string
  title: string
  company: string
  host: string
  location: string | null
  remote: boolean | null
  seniority: string | null
  salary: string | null
  postedAt: string | null // YYYY-MM-DD, when the vacancy was published, if the page says
  matchScore: number
  matchReason: string
  // Seen on a page fetched in this run, not only in search results or an old cached copy.
  verified: boolean
}

export type Phase = 'thinking' | 'searching' | 'fetching' | 'saving' | 'writing'

export type SearchEvent =
  | { type: 'log'; text: string; tone?: 'ok' | 'warn' }
  | { type: 'jobs'; jobs: Job[] }
  | { type: 'usage'; usage: Usage }
  | { type: 'progress'; phase: Phase; step: number }
  // Jobs saved earlier in the run whose page the agent opened later: they are verified after all.
  | { type: 'verified'; urls: string[] }
  // Jobs already in the tracker that the agent met on this run's pages and left alone, as asked.
  | { type: 'known'; count: number }

const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] }

export const SAVE_JOBS = {
  name: 'save_jobs',
  description: 'Save vacancies you found so the user sees them right away. Call after each source.',
  schema: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['jobs'],
    properties: {
      jobs: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'url',
            'title',
            'company',
            'location',
            'remote',
            'seniority',
            'salary',
            'postedAt',
            'matchScore',
            'matchReason',
          ],
          properties: {
            url: { type: 'string', description: 'Direct URL of the vacancy page' },
            title: { type: 'string' },
            company: {
              type: 'string',
              description:
                'Employer as named on the page. Empty if the page does not name it: never the job board or a placeholder',
            },
            location: {
              ...nullableString,
              // DOU writes places in Ukrainian ("Київ, віддалено"), which read oddly in the English interface.
              description: `City or country of the vacancy in ${t.languageName}, translated if the page uses another language`,
            },
            remote: {
              anyOf: [{ type: 'boolean' }, { type: 'null' }],
              description:
                'true only if the whole job can be done remotely; false for office or hybrid work with office days; null if the page does not say',
            },
            seniority: { ...nullableString, description: 'junior, middle, senior, lead, ...' },
            salary: {
              ...nullableString,
              description: 'Amount as written, e.g. "$3000–4500". null if the page shows no numbers: no placeholders',
            },
            postedAt: {
              ...nullableString,
              description:
                'Publication date as YYYY-MM-DD if the page shows it; convert "3 days ago" using today\'s date. null if unknown',
            },
            matchScore: { type: 'integer', description: '0-100' },
            matchReason: { type: 'string', description: `1-2 sentences in ${t.languageName}` },
          },
        },
      },
    },
  },
}

export const PER_RUN = { search: 10, fetch: 30 }
const MAX_JOBS_PER_CALL = 30
const MAX_JOBS_PER_RUN = 150
const MAX_SUMMARY = 600
// A fetched copy older than this may come from a cache and show a vacancy that has since closed.
const FRESH_MS = 3 * 24 * 60 * 60 * 1000

// A prompt-injected page can try to keep the agent busy: stop on pages, searches, jobs or money.
// Returns the limit the run has reached, so the user is told why it stopped early.
export const limitHit = (usage: Usage, saved: number, model: string) =>
  usage.webFetches >= PER_RUN.fetch
    ? 'pages'
    : usage.webSearches >= PER_RUN.search
      ? 'searches'
      : saved >= MAX_JOBS_PER_RUN
        ? 'jobs'
        : estimateCost(usage, model) >= modelInfo(model).maxCost
          ? 'cost'
          : null

// A web page the agent's final words cite. The providers require showing these as links.
export type Source = { url: string; title: string }

// Cited pages from the final text. A cited URL becomes a link, so it passes the same checks as a saved job's URL
// and must be on a domain the run was allowed to search (or a subdomain of one, as the providers' allowed_domains
// match). No duplicates, a short title, at most a handful.
export function citedSources(raw: { url?: unknown; title?: unknown }[], domains: string[]) {
  const sources: Source[] = []
  for (const { url, title } of raw) {
    const parsed = typeof url === 'string' ? parseUrl(url, { keepQuery: true }) : 'no url'
    if (typeof parsed === 'string' || sources.some(s => s.url === parsed.url)) continue
    if (!domains.some(d => parsed.host === d || parsed.host.endsWith(`.${d}`))) continue
    const name = typeof title === 'string' && title.trim() ? title.trim() : parsed.host
    sources.push({ url: parsed.url, title: shorten(name, 90) })
    if (sources.length === 8) break
  }
  return sources
}

// The prompt asks for 2-3 sentences, but models often write more: a longer text ends at its last whole sentence
// that fits, not mid-word. Only when that would drop more than half does it fall back to a word and "…".
export function finalSummary(text: string) {
  // A small model sometimes copies the save_jobs result into its summary word for word: an English line in the
  // user's language, about a count the summary already gives.
  const plain = plainText(text.replace(/\s*Total saved in this run:\s*\d+\.?/gi, '').trim())
  if (plain.length <= MAX_SUMMARY) return plain
  const cut = plain.slice(0, MAX_SUMMARY)
  const end = Math.max(...[...cut.matchAll(/[.!?…](?=\s)|[.!?…]$/g)].map(m => m.index + 1), 0)
  return end > MAX_SUMMARY / 2 ? cut.slice(0, end).trimEnd() : shorten(plain, MAX_SUMMARY)
}

// A URL for the run log: no scheme, and percent-escapes shown as the text they stand for ("Sales%20Manager" is
// "Sales Manager"). decodeURI keeps the escapes of ?, &, = and /, so the log never misreads where a query starts.
export function logUrl(url: string) {
  const bare = url.replace(/^https?:\/\//, '')
  try {
    return decodeURI(bare).slice(0, 90)
  } catch {
    return bare.slice(0, 90)
  }
}

export function shorten(text: string, max: number) {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  const space = cut.search(/\s\S*$/)
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

// A page the provider fetched in this run: its text, lower-cased with collapsed spaces, and when it was retrieved.
export type Page = { url: string; text: string; retrievedAt: number }

// known: URLs already in the tracker, which the agent was asked to skip.
// readsPages: the provider returns the text of the pages it opened (see PROVIDERS), so a job that no page vouches for
// was never on a page of this run, and the date the model gave it has nothing behind it.
export const newRun = (targets: { host: string; url: string }[], known: string[] = [], readsPages = false) => ({
  targets,
  known,
  readsPages,
  seen: new Set<string>(),
  pages: [] as Page[],
  saved: [] as Job[],
})

type Run = ReturnType<typeof newRun>

// The pages the agent opened, for the rotation: what a search covered is what it opened.
export const openedUrls = (run: Run) => run.pages.map(page => page.url)

// The vacancy id in a Djinni vacancy URL ("/jobs/849497-senior-sales-manager"), the only page there with a date.
const djinniId = (url: string) => /^https?:\/\/(?:www\.)?djinni\.co\/jobs\/(\d+)-/.exec(url)?.[1]

// Seen in real runs: web3.career shows only an age ("9d ago") counted from the last repost, so a vacancy from August
// looked a day old, and models turned the age into wrong dates, once a year off. No date beats a wrong one.
const undatedHost = (url: string) => /^https:\/\/(?:[^/]+\.)?web3\.career\//.test(url)

// One save_jobs call: validate the jobs, mark the verified ones, report them, and return the tool result text.
export function saveJobs(input: unknown, run: Run, onEvent: (event: SearchEvent) => void) {
  const raw = (input as { jobs?: unknown }).jobs
  // Cut to what is left of the run's limit too, so one call cannot overshoot it.
  const left = MAX_JOBS_PER_RUN - run.seen.size
  const {
    jobs: accepted,
    rejected,
    positions,
  } = acceptJobs(Array.isArray(raw) ? raw.slice(0, MAX_JOBS_PER_CALL) : [], run.targets, run.seen, left)
  const checked = accepted.map(job => {
    const verified = isVerified(job, run.pages)
    // Seen in real runs: a closed vacancy from search results saved as "posted today", and Djinni vacancies from a
    // listing, which shows no dates, all dated today. With page text we know where a date could come from:
    // no date beats a made-up one.
    const id = djinniId(job.url)
    const dated =
      !undatedHost(job.url) && (!run.readsPages || (verified && (!id || run.pages.some(page => djinniId(page.url) === id))))
    return { ...job, verified, postedAt: dated ? job.postedAt : null }
  })
  run.saved.push(...checked)
  if (checked.length) onEvent({ type: 'jobs', jobs: checked })
  const unverified = checked.filter(job => !job.verified).length
  // A batch with nothing new (already saved in this run, invalid, or an empty list) is not "Saved 0 jobs".
  if (checked.length) onEvent({ type: 'log', text: t.agent.saved(checked.length, unverified), tone: unverified ? 'warn' : 'ok' })
  else onEvent({ type: 'log', text: t.agent.savedNone })
  // Seen in real runs: Opus saved 7 of 10 vacancies found only through web_search and never opened their pages,
  // so they stayed unconfirmed and undated. A provider that reads pages knows which jobs no page shows: the agent
  // is told, by position in its call, to open them; recheck() confirms the ones it does.
  const unseen = run.readsPages ? checked.flatMap((job, i) => (job.verified ? [] : [`#${positions[i]}`])) : []
  // Counts and positions only: echoing model-chosen URLs back would give them the authority of a tool result.
  // The run total is what the final summary may cite: models counted their own calls and got it wrong.
  return [
    `Saved ${accepted.length}.`,
    unseen.length
      ? `Not confirmed ${unseen.length} (${unseen.join(', ')} in this call): no page you fetched in this run shows them, and search results do not count. Open their vacancy pages before you finish.`
      : '',
    rejected ? `Rejected ${rejected} (invalid or not on an allowed source).` : '',
    `Total saved in this run: ${run.saved.length}.`,
    accepted.length === left ? 'The job limit for this run is reached.' : '',
  ]
    .filter(Boolean)
    .join(' ')
}

// At the end of a run, however it ended: the agent often opens a vacancy page after saving it.
export function recheck(run: Run, onEvent: (event: SearchEvent) => void) {
  const urls = run.saved.filter(job => !job.verified && isVerified(job, run.pages)).map(job => job.url)
  if (urls.length) {
    const verified = new Set(urls)
    run.saved = run.saved.map(job => (verified.has(job.url) ? { ...job, verified: true } : job))
    onEvent({ type: 'verified', urls })
    onEvent({ type: 'log', text: t.agent.rechecked(urls.length), tone: 'ok' })
  }
  // Known jobs that were on a page of this run and were not saved again: the user is told how many, so a run
  // that found nothing new does not read as a failed one.
  const count = run.known.filter(url => !run.seen.has(url) && isVerified({ url }, run.pages)).length
  if (count) onEvent({ type: 'known', count })
}

// Checked on our side, not trusted from the model: a fresh page from this run must be the vacancy itself,
// or a feed or listing that links to it. A title alone proves nothing: a real title from a listing can sit on an
// invented URL. The link must name the vacancy (an id: a digit in its last path segment or its query), since a
// generic path such as /vacancies is on every page of the site, and must not be the start of a longer link
// (/jobs/1 in /jobs/12). A relative link points at the page's own host only.
export function isVerified(job: Pick<Job, 'url'>, pages: Page[], now = Date.now()) {
  const url = new URL(job.url)
  const link = `${url.pathname.replace(/\/$/, '')}${url.search}`.toLowerCase()
  const specific = /\d[^/]*\/?$/.test(url.pathname) || /\d/.test(url.search)
  // On Djinni a path ending in "<id>-<slug>" names the vacancy by its id, and a wrong slug redirects to it.
  // The model often rewrites the slug: drops a trailing "-", finishes a word the site cut off. So such a link
  // is matched up to "<id>-". A bare id is not: /jobs/<id> without a slug is a 404. Other sites match in full.
  const byId = url.hostname !== 'djinni.co' || url.search ? null : /^(.*\/\d+-)[^/]+$/.exec(link)?.[1]
  return pages.some(page => {
    if (!(now - page.retrievedAt <= FRESH_MS)) return false
    const fetched = parseUrl(page.url, { keepQuery: true })
    if (typeof fetched === 'string') return false
    if (fetched.url === job.url) return true
    if (!specific) return false
    if (byId)
      return (
        page.text.includes(`${url.hostname}${byId}`) ||
        (fetched.host === url.hostname &&
          (page.text.includes(byId) || new URL(fetched.url).pathname.toLowerCase().startsWith(byId)))
      )
    return linked(page.text, `${url.hostname}${link}`) || (fetched.host === url.hostname && linked(page.text, link))
  })
}

function linked(text: string, link: string) {
  for (let i = text.indexOf(link); i !== -1; i = text.indexOf(link, i + 1))
    if (!/[\w-]/.test(text[i + link.length] ?? '')) return true
  return false
}

// Tool input is model output shaped by untrusted pages: validate every field, and keep only URLs on the chosen sources.
export function acceptJobs(raw: unknown[], targets: { host: string; url: string }[], seen: Set<string>, max = Infinity) {
  const jobs: Omit<Job, 'verified'>[] = []
  // Each accepted job's 1-based position in `raw`, so the agent can be told which of its jobs were held back.
  const positions: number[] = []
  let rejected = 0
  for (const [i, r] of raw.entries()) {
    if (jobs.length >= max) break
    const job = sanitizeJob(r)
    if (!job || !onTarget(targets, job.url)) {
      rejected++
      continue
    }
    if (seen.has(job.url)) continue
    seen.add(job.url)
    jobs.push(job)
    positions.push(i + 1)
  }
  return { jobs, rejected, positions }
}
