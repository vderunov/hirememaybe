import { TOP50 } from './data/top50.ts'
import { t } from './i18n.ts'
import { classifySource, parseUrl } from './lib/validate.ts'

const WEB3_QUERIES = 2

// Words that name a level or the job itself, not a tag: "Senior Golang Developer" is the "golang" tag.
const TITLE_WORDS = new Set(
  'senior sr middle mid junior jr lead principal staff head chief developer developers engineer engineers dev programmer specialist expert remote'.split(
    ' ',
  ),
)

// web3.career's own names for common keywords, checked on the site: an unknown tag page is a 404.
const WEB3_ALIASES: Record<string, string> = {
  qa: 'quality-assurance',
  'qa-automation': 'quality-assurance',
  'automation-qa': 'quality-assurance',
  'manual-qa': 'quality-assurance',
  tester: 'quality-assurance',
  testing: 'quality-assurance',
  go: 'golang',
  nodejs: 'node',
  'node-js': 'node',
  fullstack: 'full-stack',
  frontend: 'front-end',
  'back-end': 'backend',
  'next-js': 'nextjs',
  reactjs: 'react',
  'react-js': 'react',
  vuejs: 'vue',
  'vue-js': 'vue',
  angularjs: 'angular',
  csharp: 'c-sharp',
  cpp: 'c-plus-plus',
  'dev-ops': 'devops',
  sre: 'devops',
  ml: 'machine-learning',
  'smart-contracts': 'smart-contract',
  'data-analyst': 'analyst',
  'business-analyst': 'analyst',
  'bi-analyst': 'analyst',
  ui: 'design',
  ux: 'design',
  'ui-ux': 'design',
  designer: 'design',
  'graphic-designer': 'design',
  smm: 'marketing',
  'performance-marketing': 'marketing',
}

// "React Native" -> "react-native", "QA Automation Engineer" -> "quality-assurance": the way web3.career names its tag pages.
export function web3Tag(query: string) {
  const words = query
    .toLowerCase()
    .replace(/c\+\+/g, ' cpp ')
    .replace(/c#/g, ' csharp ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  // A title made only of such words ("Developer") keeps them: there is nothing else to search by.
  const kept = words.filter(word => !TITLE_WORDS.has(word))
  const slug = (kept.length ? kept : words).join('-')
  return WEB3_ALIASES[slug] ?? slug
}

// A role keyword searched as text also finds every vacancy that only mentions it: "HR" on Djinni returned React
// Native and Sales jobs that name an HR contact. For a role the board has a category for, the agent opens the
// category instead, so the same pages hold several times more fitting vacancies. Values checked on the boards
// (Djinni: primary_keyword, several allowed; DOU: category). Technologies stay a text search: "Python" should
// also find a QA or Data job that uses it. A board left out keeps the text search for that role.
const ROLE_CATEGORIES: Record<string, { djinni?: string[]; dou?: string }> = {
  hr: { djinni: ['HR', 'Recruiter'], dou: 'HR' },
  recruiter: { djinni: ['HR', 'Recruiter'], dou: 'HR' },
  qa: { djinni: ['QA', 'QA Automation'], dou: 'QA' },
  devops: { djinni: ['DevOps'], dou: 'DevOps' },
  'data science': { djinni: ['Data Science'], dou: 'Data Science' },
  'product manager': { djinni: ['Product Manager'], dou: 'Product Manager' },
  'project manager': { djinni: ['Project Manager'], dou: 'Project Manager' },
  marketing: { djinni: ['Marketing'], dou: 'Marketing' },
  seo: { djinni: ['SEO'], dou: 'SEO' },
  sales: { djinni: ['Sales'], dou: 'Sales' },
  smm: { djinni: ['Social Media'] },
  'data analyst': { djinni: ['Data Analyst'] },
  'business analyst': { djinni: ['Business Analyst'] },
  // DOU only: Djinni has no category for these, its filter ignores the value and lists every job.
  'office manager': { dou: 'Office Manager' },
  frontend: { dou: 'Front End' },
  'front end': { dou: 'Front End' },
  'front-end': { dou: 'Front End' },
}

const roleCategory = (query: string) => ROLE_CATEGORIES[query.trim().toLowerCase()]

const djinniUrl = (query: string) => {
  const keys = roleCategory(query)?.djinni
  return keys
    ? `https://djinni.co/jobs/?${keys.map(k => `primary_keyword=${encodeURIComponent(k)}`).join('&')}`
    : `https://djinni.co/jobs/?all_keywords=${encodeURIComponent(query)}&search_type=full-text`
}

// A listing URL without its page number, its parameters in a fixed order: the same search on any page.
const withoutPage = (url: URL) => {
  const params = new URLSearchParams(url.search)
  params.delete('page')
  params.sort()
  return `${url.hostname}${url.pathname.replace(/\/$/, '')}?${params}`
}

// The last Djinni listing page a run opened for each query, so "search further" starts after it. A page the
// agent opened with filters of its own (?employment=remote) is another search and does not count.
export function djinniDepth(queries: string[], opened: string[], before: Record<string, number> = {}) {
  const pages = opened.flatMap(u => (URL.canParse(u) ? [new URL(u)] : [])).filter(u => u.hostname === 'djinni.co')
  return Object.fromEntries(
    queries.map(q => {
      const search = withoutPage(new URL(djinniUrl(q)))
      const numbers = pages
        .filter(page => withoutPage(page) === search)
        .map(page => Number(page.searchParams.get('page') ?? 1))
        .filter(n => Number.isInteger(n) && n > 0)
      return [q, Math.max(before[q] ?? 0, ...numbers)]
    }),
  )
}

// The two listing pages after the ones a run already opened, per query; the agent opens what its budget allows.
// "HR" and "Recruiter" share a link, so a page is listed once.
export const djinniNextUrls = (queries: string[], depth: Record<string, number>) => [
  ...new Set(
    queries.flatMap(q => {
      const next = (depth[q] ?? 0) + 1
      return [next, next + 1].map(n => (n === 1 ? djinniUrl(q) : `${djinniUrl(q)}&page=${n}`))
    }),
  ),
]

// path: 'feeds/' for the RSS feed, '' for the HTML page.
const douUrl = (query: string, path: string) => {
  const category = roleCategory(query)?.dou
  return category
    ? `https://jobs.dou.ua/vacancies/${path}?category=${encodeURIComponent(category)}`
    : `https://jobs.dou.ua/vacancies/${path}?search=${encodeURIComponent(query)}&descr=1`
}

// searchUrls are starting points for the agent. web_fetch may only open URLs that appear in the conversation,
// so we put ready-made search URLs into the prompt. Verify formats on real runs and adjust here.
export const BOARDS = [
  {
    id: 'djinni',
    label: 'Djinni',
    host: 'djinni.co',
    sub: `djinni.co · ${t.sources.boardSub}`,
    group: 'main',
    // One URL per query: all_keywords needs every word, so "Data Analyst BI Analyst" would find almost nothing.
    // "HR" and "Recruiter" open the same category: one link for both.
    searchUrls: (queries: string[]) => [...new Set([...queries.map(djinniUrl), 'https://djinni.co/jobs/'])],
  },
  {
    id: 'dou',
    label: 'DOU',
    host: 'jobs.dou.ua',
    sub: `jobs.dou.ua · ${t.sources.boardSub}`,
    group: 'main',
    // The RSS feed is compact, so it costs far fewer tokens than the HTML page.
    // descr=1 searches the description too: without it DOU matches titles only, and "Playwright" finds nothing.
    // A feed per query, and the HTML page for the first one only: the agent opens it when a feed is empty.
    searchUrls: (queries: string[]) => [...new Set([...queries.map(q => douUrl(q, 'feeds/')), douUrl(queries[0], '')])],
  },
  // Web3 boards are off by default and sit in a collapsed section. They take fewer queries: the page budget is
  // shared with Djinni and DOU, which need vacancy pages opened for their dates.
  {
    id: 'solana',
    label: 'Solana Jobs',
    host: 'jobs.solana.com',
    sub: `jobs.solana.com · ${t.sources.boardSub}`,
    group: 'web3',
    // A Getro board: ?q= filters on the server. One page shows 20 vacancies and ?page= is ignored, so narrow queries.
    searchUrls: (queries: string[]) =>
      queries.slice(0, WEB3_QUERIES).map(q => `https://jobs.solana.com/jobs?q=${encodeURIComponent(q)}`),
  },
  {
    id: 'web3career',
    label: 'web3.career',
    host: 'web3.career',
    sub: `web3.career · ${t.sources.boardSub}`,
    group: 'web3',
    // No text search (?search= is ignored): tag pages like /react-jobs. An unknown tag is a 404,
    // so the latest-jobs page comes last as a fallback.
    // "Go" and "Golang" are one tag: each tag page once.
    searchUrls: (queries: string[]) => [
      ...new Set(
        queries
          .slice(0, WEB3_QUERIES)
          .map(web3Tag)
          .filter(Boolean)
          .map(tag => `https://web3.career/${tag}-jobs`),
      ),
      'https://web3.career/',
    ],
  },
] as const

export type BoardId = (typeof BOARDS)[number]['id']
export const MAIN_BOARDS = BOARDS.filter(b => b.group === 'main')
export const WEB3_BOARDS = BOARDS.filter(b => b.group === 'web3')

export const MAX_CUSTOM = 100

// Two entries are the same source when they point at the same page: scheme, case and a trailing slash
// do not matter, so "https://x.com" and "x.com/" collapse into one.
export function sourceKey(value: string) {
  const input = classifySource(value)
  return input.kind === 'url' ? input.url.replace(/^https?:\/\//, '') : value.trim().toLowerCase()
}
// One search covers the boards plus this many custom sources: the ones searched longest ago go first.
// Keeps each run inside its page and cost limits and well under the API's domain-list size.
export const RUN_CUSTOM = 20

// What the "resolve names" step found for a company name. Only confirmed pages are searched.
export type Resolution =
  | { status: 'found'; company: string; url: string; host: string; confirmed: boolean }
  | { status: 'not_found' }

export type Sources = {
  boards: Record<BoardId, boolean>
  custom: string[]
  resolved: Record<string, Resolution>
  lastSearched: Record<string, number> // custom source -> when a finished search last covered it
  top50: { on: boolean; types: (typeof COMPANY_TYPES)[number][] } // no types selected means all
}

export const COMPANY_TYPES = ['product', 'service', 'hybrid', 'outstaff'] as const

const KEY = 'hmm:v1:sources'
const empty: Sources = {
  boards: { djinni: true, dou: true, solana: false, web3career: false },
  custom: [],
  resolved: {},
  lastSearched: {},
  top50: { on: false, types: [] },
}

// Storage can be edited by anything running on this origin, and resolved pages become allowed domains,
// so every field is rebuilt and every URL re-validated instead of trusted.
export function loadSources(): Sources {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
    const boards = { ...empty.boards }
    for (const b of BOARDS) if (typeof saved.boards?.[b.id] === 'boolean') boards[b.id] = saved.boards[b.id]
    const values: unknown[] = Array.isArray(saved.custom) ? saved.custom : []
    // Keyed by sourceKey, so duplicates saved by an older version collapse into the first one.
    const unique = new Map<string, string>()
    for (const v of values) if (typeof v === 'string' && v.length <= 200 && !unique.has(sourceKey(v))) unique.set(sourceKey(v), v)
    const custom = [...unique.values()].slice(0, MAX_CUSTOM)
    const resolved: Record<string, Resolution> = {}
    for (const name of custom) {
      const r = saved.resolved?.[name]
      if (r?.status === 'not_found') resolved[name] = { status: 'not_found' }
      const parsed = r?.status === 'found' && typeof r.url === 'string' ? parseUrl(r.url) : null
      if (parsed && typeof parsed !== 'string' && parsed.url === r.url && typeof r.company === 'string')
        resolved[name] = {
          status: 'found',
          company: r.company.slice(0, 80),
          url: parsed.url,
          host: parsed.host,
          confirmed: r.confirmed === true,
        }
    }
    const lastSearched: Record<string, number> = {}
    const rotating = [...custom, ...TOP50.companies.flatMap(c => (c.slug ? [top50Key(c.slug)] : []))]
    for (const value of rotating) {
      const at = saved.lastSearched?.[value]
      if (typeof at === 'number' && Number.isFinite(at)) lastSearched[value] = at
    }
    const types: unknown[] = Array.isArray(saved.top50?.types) ? saved.top50.types : []
    const top50 = {
      on: saved.top50?.on === true,
      types: COMPANY_TYPES.filter(type => types.includes(type)),
    }
    return { boards, custom, resolved, lastSearched, top50 }
  } catch {
    return empty
  }
}

// False when storage is full or blocked: the caller tells the user the change was not kept.
export function saveSources(sources: Sources) {
  try {
    localStorage.setItem(KEY, JSON.stringify(sources))
    return true
  } catch {
    return false
  }
}

export const unresolvedNames = (s: Sources) =>
  s.custom.filter(value => classifySource(value).kind === 'name' && !s.resolved[value])

// keys: what a finished search marks as covered (rotation); boards rotate nothing.
// top50: DOU company slugs whose vacancies this target accepts (the whole Top-50 selection);
// companies: the ones this search covers.
type Target = {
  label: string
  url: string
  host: string
  keys: string[]
  board?: BoardId
  top50?: string[]
  companies?: { name: string; rank: number; slug: string }[]
}

const top50Key = (slug: string) => `top50:${slug}`

export function customTargets(s: Sources) {
  const targets: Target[] = []
  for (const value of s.custom) {
    const input = classifySource(value)
    const r = s.resolved[value]
    if (input.kind === 'url') targets.push({ label: input.host, url: input.url, host: input.host, keys: [value] })
    if (input.kind === 'name' && r?.status === 'found' && r.confirmed)
      targets.push({ label: r.company, url: r.url, host: r.host, keys: [value] })
  }
  return targets
}

export function searchTargets(s: Sources) {
  const boards: Target[] = BOARDS.filter(b => s.boards[b.id]).map(b => ({
    label: b.label,
    url: `https://${b.host}`,
    host: b.host,
    keys: [],
    board: b.id,
  }))
  const custom = rotate(customTargets(s), target => s.lastSearched[target.keys[0]])
  const top = top50Companies(s)
  const batch = rotate(top, c => s.lastSearched[top50Key(c.slug)])
  const top50: Target[] =
    s.top50.on && top.length
      ? [
          {
            label: batch.length < top.length ? t.sources.top50Batch(batch.length, top.length) : t.sources.top50Label,
            url: 'https://jobs.dou.ua',
            host: 'jobs.dou.ua',
            keys: batch.map(c => top50Key(c.slug)),
            top50: top.map(c => c.slug),
            companies: batch,
          },
        ]
      : []
  return [...boards, ...top50, ...custom]
}

// The RUN_CUSTOM items searched longest ago; never-searched first, then in their original order.
function rotate<T>(items: T[], lastSearched: (item: T) => number | undefined) {
  return items
    .map((item, order) => ({ item, order, at: lastSearched(item) ?? 0 }))
    .sort((a, b) => a.at - b.at || a.order - b.order)
    .slice(0, RUN_CUSTOM)
    .map(x => x.item)
}

export function top50Companies(s: Sources) {
  return TOP50.companies.flatMap(c =>
    c.slug && (s.top50.types.length === 0 || s.top50.types.some(type => type === c.type)) ? [{ ...c, slug: c.slug }] : [],
  )
}

// Rank in DOU's Top-50 for a DOU vacancy URL (jobs.dou.ua/companies/<slug>/vacancies/...), else null.
export function top50Rank(url: string) {
  const slug = /^https:\/\/jobs\.dou\.ua\/companies\/([^/]+)\//.exec(url)?.[1]
  return TOP50.companies.find(c => c.slug && c.slug === slug)?.rank ?? null
}

// DOU's search needs every word to match, and vacancy titles say "EPAM", not "EPAM Ukraine".
const feedName = (name: string) => name.replace(/\s+(Ukraine|Україна)$/i, '')
// One DOU feed per Top-50 company: searching the feed by company name lists that company's vacancies.
export const top50Feed = (name: string) => `https://jobs.dou.ua/vacancies/feeds/?search=${encodeURIComponent(feedName(name))}`

// What a finished search covered, for the rotation. The agent can stop before it reaches every Top-50 company,
// so a company counts only if it opened that company's feed or its vacancies page; other targets count as given.
export function coveredKeys(targets: Target[], opened: string[]) {
  const pages = opened.flatMap(url => (URL.canParse(url) ? [new URL(url)] : [])).filter(u => u.hostname === 'jobs.dou.ua')
  const covers = (c: { name: string; slug: string }) =>
    pages.some(
      page =>
        (page.pathname.replace(/\/$/, '') === '/vacancies/feeds' &&
          page.searchParams.get('search')?.trim().toLowerCase() === feedName(c.name).toLowerCase()) ||
        page.pathname.replace(/\/$/, '') === `/companies/${c.slug}/vacancies`,
    )
  return targets.flatMap(target => (target.companies ? target.companies.filter(covers).map(c => top50Key(c.slug)) : target.keys))
}

export function markSearched(s: Sources, keys: string[], at = Date.now()) {
  return { ...s, lastSearched: { ...s.lastSearched, ...Object.fromEntries(keys.map(key => [key, at])) } }
}

// Job-board hosts where many companies live under one domain: the path or subdomain names the company.
// Jobs from such a source must stay under its URL, or the agent could pick up anyone's board there.
const MULTI_TENANT = [
  'jobs.dou.ua',
  'lever.co',
  'greenhouse.io',
  'workable.com',
  'bamboohr.com',
  'recruitee.com',
  'breezy.hr',
  'teamtailor.com',
  'smartrecruiters.com',
  'ashbyhq.com',
  'myworkdayjobs.com',
  'myworkdaysite.com',
  'jobvite.com',
  'join.com',
  'comeet.com',
  'wellfound.com',
  'linkedin.com',
  'github.io',
  'notion.site',
  'google.com',
  'pages.dev',
  'vercel.app',
  'netlify.app',
]

export const isMultiTenant = (host: string) => MULTI_TENANT.some(d => host === d || host.endsWith(`.${d}`))

export function onTarget(targets: { host: string; url: string; top50?: string[] }[], url: string) {
  const job = new URL(url)
  return targets.some(t => {
    if (t.top50) return job.hostname === t.host && t.top50.some(slug => job.pathname.startsWith(`/companies/${slug}/`))
    if (!isMultiTenant(t.host)) return job.hostname === t.host || job.hostname.endsWith(`.${t.host}`)
    const path = new URL(t.url).pathname.replace(/\/$/, '')
    return job.hostname === t.host && (job.pathname === path || job.pathname.startsWith(`${path}/`))
  })
}

// On any of the user's sources, not only the ones the next run covers.
export const onSources = (s: Sources, url: string) =>
  onTarget([...searchTargets(s).filter(target => target.board || target.top50), ...customTargets(s)], url)

export const allowedDomains = (s: Sources) => [...new Set(searchTargets(s).map(t => t.host))]
