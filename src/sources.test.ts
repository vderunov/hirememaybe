import { expect, test, vi } from 'vitest'
import {
  allowedDomains,
  BOARDS,
  coveredKeys,
  djinniDepth,
  djinniNextUrls,
  loadSources,
  type Sources,
  saveSources,
  searchTargets,
  unresolvedNames,
  web3Tag,
} from './sources.ts'

const base: Sources = {
  boards: { djinni: true, dou: true, solana: false, web3career: false },
  custom: [],
  resolved: {},
  lastSearched: {},
  top50: { on: false, types: [] },
}

test('defaults: both boards on, no custom sources', () => {
  expect(loadSources()).toEqual(base)
})

test('save and load; partial saved boards merge with defaults', () => {
  saveSources({ ...base, custom: ['SoftServe'] })
  expect(loadSources().custom).toEqual(['SoftServe'])
  localStorage.setItem('hmm:v1:sources', '{"boards":{"dou":false}}')
  expect(loadSources().boards).toEqual({ djinni: true, dou: false, solana: false, web3career: false })
})

test('corrupt storage falls back to defaults', () => {
  localStorage.setItem('hmm:v1:sources', 'nope')
  expect(loadSources()).toEqual(base)
})

test('saveSources reports full or blocked storage instead of throwing', () => {
  expect(saveSources(base)).toBe(true)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  expect(saveSources({ ...base, custom: ['SoftServe'] })).toBe(false)
})

test('board search URLs are encoded ready-made links, one per query', () => {
  const [djinni, dou] = BOARDS
  expect(djinni.searchUrls(['React', 'Power BI'])).toEqual([
    'https://djinni.co/jobs/?all_keywords=React&search_type=full-text',
    'https://djinni.co/jobs/?all_keywords=Power%20BI&search_type=full-text',
    'https://djinni.co/jobs/',
  ])
  expect(dou.searchUrls(['C# & .NET'])[0]).toBe('https://jobs.dou.ua/vacancies/feeds/?search=C%23%20%26%20.NET&descr=1')
  // A feed per query, the HTML page for the first one only.
  expect(dou.searchUrls(['a', 'b'])).toEqual([
    'https://jobs.dou.ua/vacancies/feeds/?search=a&descr=1',
    'https://jobs.dou.ua/vacancies/feeds/?search=b&descr=1',
    'https://jobs.dou.ua/vacancies/?search=a&descr=1',
  ])
})

test('a role with a board category opens the category, not a text search', () => {
  const [djinni, dou] = BOARDS
  // Any case and spacing; "HR" and "Recruiter" share one Djinni link, a technology stays a text search.
  expect(djinni.searchUrls([' hr ', 'Recruiter', 'Python'])).toEqual([
    'https://djinni.co/jobs/?primary_keyword=HR&primary_keyword=Recruiter',
    'https://djinni.co/jobs/?all_keywords=Python&search_type=full-text',
    'https://djinni.co/jobs/',
  ])
  expect(dou.searchUrls(['HR', 'Python'])).toEqual([
    'https://jobs.dou.ua/vacancies/feeds/?category=HR',
    'https://jobs.dou.ua/vacancies/feeds/?search=Python&descr=1',
    'https://jobs.dou.ua/vacancies/?category=HR',
  ])
  expect(dou.searchUrls(['Product Manager'])).toEqual([
    'https://jobs.dou.ua/vacancies/feeds/?category=Product%20Manager',
    'https://jobs.dou.ua/vacancies/?category=Product%20Manager',
  ])
  // No Djinni category for Office Manager or Front End: DOU opens its category, Djinni keeps the text search.
  expect(dou.searchUrls(['Office Manager', 'Front-End'])).toEqual([
    'https://jobs.dou.ua/vacancies/feeds/?category=Office%20Manager',
    'https://jobs.dou.ua/vacancies/feeds/?category=Front%20End',
    'https://jobs.dou.ua/vacancies/?category=Office%20Manager',
  ])
  expect(djinni.searchUrls(['Frontend'])[0]).toBe('https://djinni.co/jobs/?all_keywords=Frontend&search_type=full-text')
  // No DOU category for SMM: Djinni opens its category, DOU keeps the text search.
  expect(djinni.searchUrls(['SMM'])[0]).toBe('https://djinni.co/jobs/?primary_keyword=Social%20Media')
  expect(dou.searchUrls(['SMM'])[0]).toBe('https://jobs.dou.ua/vacancies/feeds/?search=SMM&descr=1')
})

test('djinniDepth: the last listing page opened per query; other searches and hosts do not count', () => {
  const opened = [
    'https://djinni.co/jobs/?primary_keyword=Recruiter&primary_keyword=HR', // other parameter order, page 1
    'https://djinni.co/jobs/?primary_keyword=HR&primary_keyword=Recruiter&page=3',
    'https://djinni.co/jobs/?primary_keyword=HR&employment=remote&page=9', // the agent's own filter: another search
    'https://djinni.co/jobs/?all_keywords=Python&search_type=full-text&page=x',
    'https://jobs.dou.ua/vacancies/?category=HR&page=7',
    'not a url',
  ]
  expect(djinniDepth(['HR', 'Python', 'Go'], opened)).toEqual({ HR: 3, Python: 0, Go: 0 })
  // A further run never goes back: the depth before it stays when it opens less.
  expect(djinniDepth(['HR'], [], { HR: 4 })).toEqual({ HR: 4 })
})

test('djinniNextUrls: the two pages after the last one opened, a shared link listed once', () => {
  expect(djinniNextUrls(['HR', 'Recruiter', 'Python'], { HR: 2, Recruiter: 2 })).toEqual([
    'https://djinni.co/jobs/?primary_keyword=HR&primary_keyword=Recruiter&page=3',
    'https://djinni.co/jobs/?primary_keyword=HR&primary_keyword=Recruiter&page=4',
    // Never opened: from the first page.
    'https://djinni.co/jobs/?all_keywords=Python&search_type=full-text',
    'https://djinni.co/jobs/?all_keywords=Python&search_type=full-text&page=2',
  ])
})

test('unresolvedNames: only names without a resolution', () => {
  const s: Sources = {
    ...base,
    custom: ['SoftServe', 'EPAM', 'macpaw.com', 'http://192.168.0.1'],
    resolved: { EPAM: { status: 'not_found' } },
  }
  expect(unresolvedNames(s)).toEqual(['SoftServe'])
})

test('searchTargets: enabled boards, valid URLs and confirmed companies only', () => {
  const s: Sources = {
    boards: { djinni: false, dou: true, solana: false, web3career: false },
    custom: ['macpaw.com/careers', 'http://192.168.0.1', 'SoftServe', 'EPAM', 'Nowhere', 'Pending'],
    resolved: {
      SoftServe: {
        status: 'found',
        company: 'SoftServe',
        url: 'https://career.softserveinc.com',
        host: 'career.softserveinc.com',
        confirmed: true,
      },
      EPAM: { status: 'found', company: 'EPAM', url: 'https://www.epam.com/careers', host: 'www.epam.com', confirmed: false },
      Nowhere: { status: 'not_found' },
    },
    lastSearched: {},
    top50: { on: false, types: [] },
  }
  expect(searchTargets(s)).toEqual([
    { label: 'DOU', url: 'https://jobs.dou.ua', host: 'jobs.dou.ua', keys: [], board: 'dou' },
    { label: 'macpaw.com', url: 'https://macpaw.com/careers', host: 'macpaw.com', keys: ['macpaw.com/careers'] },
    { label: 'SoftServe', url: 'https://career.softserveinc.com', host: 'career.softserveinc.com', keys: ['SoftServe'] },
  ])
})

test('allowedDomains is the unique host list', () => {
  const s: Sources = { ...base, custom: ['https://jobs.dou.ua/companies/acme', 'djinni.co/jobs'] }
  expect(allowedDomains(s)).toEqual(['djinni.co', 'jobs.dou.ua'])
})

test('isMultiTenant recognizes shared job hosts and their subdomains only', async () => {
  const { isMultiTenant } = await import('./sources.ts')
  expect(isMultiTenant('jobs.lever.co')).toBe(true)
  expect(isMultiTenant('someone.github.io')).toBe(true)
  expect(isMultiTenant('djinni.co')).toBe(false)
  expect(isMultiTenant('notlever.co')).toBe(false)
  expect(isMultiTenant('acme.wd3.myworkdayjobs.com')).toBe(true)
  expect(isMultiTenant('jobs.dou.ua')).toBe(true)
  for (const host of [
    'jobs.jobvite.com',
    'wd3.myworkdaysite.com',
    'join.com',
    'www.comeet.com',
    'wellfound.com',
    'www.linkedin.com',
  ])
    expect(isMultiTenant(host)).toBe(true)
})

test('onTarget: a custom DOU company source accepts only that company, the DOU board accepts all', async () => {
  const { onTarget } = await import('./sources.ts')
  const company = [{ host: 'jobs.dou.ua', url: 'https://jobs.dou.ua/companies/acme' }]
  expect(onTarget(company, 'https://jobs.dou.ua/companies/acme/vacancies/1')).toBe(true)
  expect(onTarget(company, 'https://jobs.dou.ua/companies/other/vacancies/1')).toBe(false)
  const board = [{ host: 'jobs.dou.ua', url: 'https://jobs.dou.ua' }]
  expect(onTarget(board, 'https://jobs.dou.ua/companies/other/vacancies/1')).toBe(true)
})

test('onTarget: a source URL with a trailing slash still scopes its path', async () => {
  const { onTarget } = await import('./sources.ts')
  const t = [{ host: 'boards.greenhouse.io', url: 'https://boards.greenhouse.io/acme/' }]
  expect(onTarget(t, 'https://boards.greenhouse.io/acme/jobs/1')).toBe(true)
  expect(onTarget(t, 'https://boards.greenhouse.io/other/jobs/1')).toBe(false)
})

// Anything on the same origin can write storage; resolved pages become allowed domains.
test('loadSources re-validates everything read from storage', () => {
  localStorage.setItem(
    'hmm:v1:sources',
    JSON.stringify({
      boards: { djinni: 'yes', dou: false, evil: true },
      custom: ['Acme', 'Bad', 'Mismatch', 'Gone', 42, 'x'.repeat(201), 'Acme'],
      resolved: {
        Acme: { status: 'found', company: 'A'.repeat(100), url: 'https://acme.com/jobs', host: 'acme.com', confirmed: 'true' },
        Bad: { status: 'found', company: 'Bad', url: 'javascript:alert(1)', host: 'evil.com', confirmed: true },
        Mismatch: { status: 'found', company: 'M', url: 'https://EVIL.com/', host: 'evil.com', confirmed: true },
        Gone: { status: 'not_found' },
        Ghost: { status: 'found', company: 'G', url: 'https://ghost.com', host: 'ghost.com', confirmed: true },
      },
    }),
  )
  const s = loadSources()
  expect(s.boards).toEqual({ djinni: true, dou: false, solana: false, web3career: false })
  expect(s.custom).toEqual(['Acme', 'Bad', 'Mismatch', 'Gone'])
  expect(s.resolved).toEqual({
    Acme: { status: 'found', company: 'A'.repeat(80), url: 'https://acme.com/jobs', host: 'acme.com', confirmed: false },
    Gone: { status: 'not_found' },
  })
})

test('loadSources caps custom sources at 100 and survives null or odd shapes', () => {
  localStorage.setItem(
    'hmm:v1:sources',
    JSON.stringify({ custom: Array.from({ length: 120 }, (_, i) => `c${i}.com`), resolved: null }),
  )
  expect(loadSources().custom).toHaveLength(100)
  localStorage.setItem('hmm:v1:sources', 'null')
  expect(loadSources()).toEqual(base)
  localStorage.setItem('hmm:v1:sources', JSON.stringify({ custom: 'nope', boards: null }))
  expect(loadSources()).toEqual(base)
})

const many = (n: number): Sources => ({
  ...base,
  boards: { djinni: true, dou: false, solana: false, web3career: false },
  custom: Array.from({ length: n }, (_, i) => `c${i}.com`),
})

test('a search takes the boards plus 20 custom sources, never-searched first in list order', () => {
  const targets = searchTargets(many(30))
  expect(targets[0].label).toBe('Djinni')
  expect(targets.slice(1).map(t => t.keys[0])).toEqual(Array.from({ length: 20 }, (_, i) => `c${i}.com`))
})

test('after a search its sources go to the back; the next search takes the rest', async () => {
  const { markSearched } = await import('./sources.ts')
  const s = many(30)
  const first = searchTargets(s).flatMap(t => t.keys)
  const after = markSearched(s, first, 1000)
  const second = searchTargets(after).flatMap(t => t.keys)
  expect(second.slice(0, 10)).toEqual(Array.from({ length: 10 }, (_, i) => `c${i + 20}.com`))
  // Then the oldest of the first batch fill the remaining 10 places.
  expect(second.slice(10)).toEqual(first.slice(0, 10))
})

test('loadSources keeps only numeric lastSearched entries for listed sources', () => {
  localStorage.setItem(
    'hmm:v1:sources',
    JSON.stringify({ custom: ['a.com', 'b.com'], lastSearched: { 'a.com': 5, 'b.com': 'x', 'gone.com': 7 } }),
  )
  expect(loadSources().lastSearched).toEqual({ 'a.com': 5 })
})

test('loadSources keeps a valid Top-50 selection only', () => {
  localStorage.setItem(
    'hmm:v1:sources',
    JSON.stringify({ top50: { on: 'yes', types: ['outstaff', 'evil', 'product', 'hybrid'] } }),
  )
  expect(loadSources().top50).toEqual({ on: false, types: ['product', 'hybrid', 'outstaff'] })
  localStorage.setItem('hmm:v1:sources', JSON.stringify({ top50: { on: true } }))
  expect(loadSources().top50).toEqual({ on: true, types: [] })
})

test('Top-50: companies with a DOU page, filtered by type; a search target that accepts only their vacancies', async () => {
  const { top50Companies, top50Rank, onTarget } = await import('./sources.ts')
  const all = top50Companies({ ...base, top50: { on: true, types: [] } })
  expect(all).toHaveLength(49) // NIX has no DOU page
  // Every type selected is the same as none selected.
  const every = top50Companies({ ...base, top50: { on: true, types: ['product', 'service', 'hybrid', 'outstaff'] } })
  expect(every).toEqual(all)
  const product = top50Companies({ ...base, top50: { on: true, types: ['product'] } })
  const productSlugs = [
    'ajax-systems',
    'genesis-technology-partners',
    'evoplay',
    'skelar',
    'nova-digital',
    'upstars',
    'evo',
    'autodoc',
    'mono',
    'fozzy',
    'megogonet-',
    'binotel',
    'uklon',
    'playtech',
    'king-group',
    'plarium',
    'thedigital',
    'netcracker',
    'betterme',
    'wix',
    'playrix',
  ]
  expect(product.map(c => c.slug)).toEqual(productSlugs)

  expect(searchTargets({ ...base, top50: { on: false, types: [] } }).some(t => t.top50)).toBe(false)
  const only = {
    ...base,
    boards: { djinni: false, dou: false, solana: false, web3career: false },
    top50: { on: true, types: ['product' as const] },
  }
  const [target] = searchTargets(only)
  expect(target).toMatchObject({ host: 'jobs.dou.ua', top50: productSlugs })
  expect(allowedDomains(only)).toEqual(['jobs.dou.ua'])

  expect(onTarget([target], 'https://jobs.dou.ua/companies/ajax-systems/vacancies/123/')).toBe(true)
  expect(onTarget([target], 'https://jobs.dou.ua/companies/softserve/vacancies/1/')).toBe(false) // service, not selected
  expect(onTarget([target], 'https://jobs.dou.ua/companies/ajax-systems-evil/vacancies/1/')).toBe(false)
  expect(onTarget([target], 'https://djinni.co/companies/ajax-systems/x')).toBe(false)

  expect(top50Rank('https://jobs.dou.ua/companies/softserve/vacancies/1')).toBe(2)
  expect(top50Rank('https://jobs.dou.ua/companies/unknown-co/vacancies/1')).toBeNull()
  expect(top50Rank('https://djinni.co/jobs/1')).toBeNull()
})

test('Top-50 rotates 20 companies per search; the label says so; keys are remembered across loads', async () => {
  const { markSearched } = await import('./sources.ts')
  const s: Sources = {
    ...base,
    boards: { djinni: false, dou: false, solana: false, web3career: false },
    top50: { on: true, types: [] },
  }
  const [first] = searchTargets(s)
  expect(first.companies).toHaveLength(20)
  expect(first.companies!.map(c => c.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21])
  expect(first.top50).toHaveLength(49) // all selected companies stay acceptable
  expect(first.label).toBe('ТОП-50 DOU (20\u00a0з\u00a049\u00a0цього\u00a0разу)')
  const next = searchTargets(markSearched(s, first.keys!, 1000))[0]
  expect(next.companies![0].rank).toBe(22)

  localStorage.setItem('hmm:v1:sources', JSON.stringify({ lastSearched: { 'top50:softserve': 9, 'top50:nope': 1 } }))
  expect(loadSources().lastSearched).toEqual({ 'top50:softserve': 9 })

  const hybrid = searchTargets({ ...s, top50: { on: true, types: ['hybrid'] } })[0]
  expect(hybrid.label).toBe('ТОП-50 DOU') // a selection of 20 or fewer needs no batch label
})

test('duplicates saved by an older version collapse into the first spelling', () => {
  localStorage.setItem(
    'hmm:v1:sources',
    JSON.stringify({ custom: ['https://career.sigma.software', 'career.sigma.software/', 'SoftServe', 'softserve'] }),
  )
  expect(loadSources().custom).toEqual(['https://career.sigma.software', 'SoftServe'])
})

test('onSources: any chosen source counts, not only the ones the next run covers', async () => {
  const { onSources, loadSources, RUN_CUSTOM } = await import('./sources.ts')
  const custom = Array.from({ length: RUN_CUSTOM + 5 }, (_, i) => `company${i}.com`)
  localStorage.setItem(
    'hmm:v1:sources',
    JSON.stringify({
      boards: { djinni: true, dou: false, solana: false, web3career: false },
      custom,
      top50: { on: true, types: [] },
    }),
  )
  const s = loadSources()
  expect(onSources(s, `https://company${RUN_CUSTOM + 4}.com/jobs/1`)).toBe(true)
  expect(onSources(s, 'https://djinni.co/jobs/1')).toBe(true)
  expect(onSources(s, 'https://jobs.dou.ua/companies/softserve/vacancies/1')).toBe(true)
  expect(onSources(s, 'https://jobs.dou.ua/companies/nobody/vacancies/1')).toBe(false)
  expect(onSources(s, 'https://evil.example.org/jobs/1')).toBe(false)
})

test('web3 board URLs: at most 2 queries; web3.career by tag page with the latest jobs as a fallback', () => {
  const solana = BOARDS.find(b => b.id === 'solana')!
  const web3 = BOARDS.find(b => b.id === 'web3career')!
  expect(solana.searchUrls(['React Native', 'C#', 'Rust'])).toEqual([
    'https://jobs.solana.com/jobs?q=React%20Native',
    'https://jobs.solana.com/jobs?q=C%23',
  ])
  expect(web3.searchUrls(['React Native', '  Front-End!  ', 'Rust'])).toEqual([
    'https://web3.career/react-native-jobs',
    'https://web3.career/front-end-jobs',
    'https://web3.career/',
  ])
  // A query with no letters or digits makes no tag page, only the fallback.
  expect(web3.searchUrls(['дизайнер'])).toEqual(['https://web3.career/'])
})

test('web3 boards are off by default: the targets and allowed domains stay Djinni and DOU', () => {
  const s = loadSources()
  expect(searchTargets(s).map(t => t.host)).toEqual(['djinni.co', 'jobs.dou.ua'])
  expect(allowedDomains(s)).toEqual(['djinni.co', 'jobs.dou.ua'])
  const on: Sources = { ...s, boards: { ...s.boards, solana: true, web3career: true } }
  expect(searchTargets(on).map(t => t.board)).toEqual(['djinni', 'dou', 'solana', 'web3career'])
  expect(allowedDomains(on)).toEqual(['djinni.co', 'jobs.dou.ua', 'jobs.solana.com', 'web3.career'])
})

test('web3.career tags: level and job words dropped, keywords mapped to the names the site uses', () => {
  const cases: [string, string][] = [
    ['QA', 'quality-assurance'],
    ['QA Automation Engineer', 'quality-assurance'],
    ['Go', 'golang'],
    ['Senior Golang Developer', 'golang'],
    ['Node.js', 'node'],
    ['Full Stack Developer', 'full-stack'],
    ['Senior Frontend Developer', 'front-end'],
    ['Smart Contract Engineer', 'smart-contract'],
    ['C++', 'c-plus-plus'],
    ['C#', 'c-sharp'],
    ['UI/UX', 'design'],
    ['Data Analyst', 'analyst'],
    ['React Native', 'react-native'],
    // Nothing but such words: keep them rather than search by nothing.
    ['Developer', 'developer'],
    ['дизайнер', ''],
  ]
  for (const [query, tag] of cases) expect([query, web3Tag(query)]).toEqual([query, tag])
  // "Go" and "Golang" are one tag page, opened once.
  expect(BOARDS.find(b => b.id === 'web3career')!.searchUrls(['Go', 'Golang'])).toEqual([
    'https://web3.career/golang-jobs',
    'https://web3.career/',
  ])
})

test('coveredKeys: a Top-50 company counts only if its feed or vacancies page was opened', () => {
  const s: Sources = { ...base, boards: { ...base.boards, djinni: false }, top50: { on: true, types: [] } }
  const targets = [
    ...searchTargets(s),
    { label: 'macpaw.com', url: 'https://macpaw.com/careers', host: 'macpaw.com', keys: ['macpaw.com/careers'] },
  ]
  const opened = [
    'https://jobs.dou.ua/vacancies/feeds/?search=EPAM', // "EPAM Ukraine" is searched without "Ukraine"
    'https://jobs.dou.ua/vacancies/feeds?search=softserve&descr=1', // no trailing slash, other case
    'https://jobs.dou.ua/companies/globallogic/vacancies/', // the company's vacancies page
    'https://jobs.dou.ua/companies/luxoft/vacancies/123456/', // one vacancy is not the company's list
    'https://djinni.co/jobs/?all_keywords=EPAM',
    'not a url',
  ]
  expect(coveredKeys(targets, opened)).toEqual([
    'top50:epam-systems',
    'top50:softserve',
    'top50:globallogic',
    'macpaw.com/careers',
  ])
  expect(coveredKeys(targets, [])).toEqual(['macpaw.com/careers'])
})
