import assert from 'node:assert/strict'
import { describe, expect, test } from 'vitest'
import { uk } from '../locales/uk.ts'
import {
  acceptJobs,
  citedSources,
  finalSummary,
  isVerified,
  logUrl,
  newRun,
  recheck,
  SAVE_JOBS,
  type SearchEvent,
  saveJobs,
  shorten,
} from './search.ts'

// Sources as acceptJobs sees them: host plus the source URL.
const on = (...hosts: string[]) => hosts.map(host => ({ host, url: `https://${host}` }))

const job = (url: string, extra = {}) => ({
  url,
  title: 'React Dev',
  company: 'Acme',
  matchScore: 80,
  matchReason: 'ok',
  ...extra,
})

test('keeps jobs on allowed domains and subdomains only', () => {
  const { jobs, rejected } = acceptJobs(
    [
      job('https://djinni.co/jobs/1-react/'),
      job('https://www.djinni.co/jobs/2'),
      job('https://evil.com/phish'),
      job('javascript:alert(1)'),
    ],
    on('djinni.co'),
    new Set(),
  )
  assert.deepEqual(
    jobs.map(j => j.url),
    ['https://djinni.co/jobs/1-react', 'https://www.djinni.co/jobs/2'],
  )
  assert.equal(rejected, 2)
})

test('rejects lookalike domains', () => {
  const { jobs } = acceptJobs(
    [job('https://notdjinni.co/jobs/1'), job('https://djinni.co.evil.com/x')],
    on('djinni.co'),
    new Set(),
  )
  assert.equal(jobs.length, 0)
})

test('dedupes across calls and clamps fields', () => {
  const seen = new Set<string>()
  acceptJobs([job('https://jobs.dou.ua/a')], on('jobs.dou.ua'), seen)
  const { jobs } = acceptJobs(
    [job('https://jobs.dou.ua/a'), job('https://jobs.dou.ua/b', { matchScore: 250, title: 'x'.repeat(500), remote: 'yes' })],
    on('jobs.dou.ua'),
    seen,
  )
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].matchScore, 100)
  assert.equal(jobs[0].title.length, 140)
  assert.equal(jobs[0].remote, null)
})

test('drops jobs without a title; keeps a job whose page does not name the employer', () => {
  const { jobs } = acceptJobs(
    [
      { url: 'https://jobs.dou.ua/a', title: ' ', company: 'A' },
      { url: 'https://jobs.dou.ua/b', title: 'React Dev' },
    ],
    on('jobs.dou.ua'),
    new Set(),
  )
  assert.deepEqual(
    jobs.map(j => [j.url, j.company]),
    [['https://jobs.dou.ua/b', '']],
  )
})

test('tolerates malformed tool input', () => {
  assert.deepEqual(acceptJobs([null, 'nope', 42], on('jobs.dou.ua'), new Set()), { jobs: [], rejected: 3, positions: [] })
  const { jobs, rejected } = acceptJobs(
    [
      { url: 42, title: 'T', company: 'C' },
      { url: 'https://jobs.dou.ua/x', title: 'T', company: 'C', matchScore: 'high', matchReason: '' },
    ],
    on('jobs.dou.ua'),
    new Set(),
  )
  assert.equal(rejected, 1)
  assert.equal(jobs[0].matchScore, 0)
  assert.equal(jobs[0].matchReason, '')
  assert.equal(jobs[0].location, null)
})

describe('acceptJobs on multi-tenant job hosts', () => {
  const lever = [{ host: 'jobs.lever.co', url: 'https://jobs.lever.co/acme' }]

  test('keeps only jobs under the source path', () => {
    const { jobs, rejected } = acceptJobs(
      [
        job('https://jobs.lever.co/acme/123'),
        job('https://jobs.lever.co/acme'),
        job('https://jobs.lever.co/evil/1'),
        job('https://jobs.lever.co/acmeevil/1'),
        job('https://x.jobs.lever.co/acme/1'),
      ],
      lever,
      new Set(),
    )
    expect(jobs.map(j => j.url)).toEqual(['https://jobs.lever.co/acme/123', 'https://jobs.lever.co/acme'])
    expect(rejected).toBe(3)
  })

  test('a tenant subdomain is matched exactly, not its siblings', () => {
    const { jobs } = acceptJobs(
      [job('https://acme.bamboohr.com/careers/1'), job('https://evil.bamboohr.com/careers/1')],
      [{ host: 'acme.bamboohr.com', url: 'https://acme.bamboohr.com' }],
      new Set(),
    )
    expect(jobs.map(j => j.host)).toEqual(['acme.bamboohr.com'])
  })
})

test('finalSummary drops the save_jobs line a model copied from its tool result', () => {
  expect(finalSummary('Знайшов чотири вакансії. Total saved in this run: 4. Спробуй «офіс-менеджер».')).toBe(
    'Знайшов чотири вакансії. Спробуй «офіс-менеджер».',
  )
})

test('finalSummary ends a long text at its last whole sentence that fits', () => {
  expect(finalSummary('  **Found** two jobs.  ')).toBe('Found two jobs.')
  const sentence = 'I saved a vacancy that fits your profile well. '
  const long = sentence.repeat(20)
  const cut = finalSummary(long)
  expect(cut.length).toBeLessThanOrEqual(600)
  expect(cut).toMatch(/well\.$/)
  expect(long.startsWith(cut)).toBe(true)
  // A sentence ending exactly at the limit is kept whole; a dot inside a word ("v2.5") is not an end.
  expect(finalSummary(`${'a'.repeat(599)}. Next sentence.`)).toBe(`${'a'.repeat(599)}.`)
  expect(finalSummary(`Short. ${'a'.repeat(400)}.${'b'.repeat(300)}`)).toMatch(/…$/)
  // No sentence end in the second half: back to a word cut with "…".
  const words = `Short. ${'word '.repeat(200)}`
  expect(finalSummary(words)).toMatch(/word…$/)
})

test('logUrl drops the scheme and shows escaped spaces as spaces, but not escaped query marks', () => {
  expect(logUrl('https://djinni.co/jobs/?all_keywords=Sales%20Manager')).toBe('djinni.co/jobs/?all_keywords=Sales Manager')
  expect(logUrl('https://jobs.dou.ua/vacancies/?search=C%2B%2B%26Go')).toBe('jobs.dou.ua/vacancies/?search=C%2B%2B%26Go')
  expect(logUrl('http://jobs.dou.ua/?search=%D0%BF%D1%80%D0%BE%D0%B4%D0%B0%D0%B6%D1%96')).toBe('jobs.dou.ua/?search=продажі')
  expect(logUrl('https://djinni.co/?q=%E0%A4')).toBe('djinni.co/?q=%E0%A4')
  expect(logUrl(`https://djinni.co/${'x'.repeat(200)}`)).toHaveLength(90)
})

test('shorten cuts at a word boundary and marks the cut', async () => {
  expect(shorten('short', 10)).toBe('short')
  expect(shorten('narrow the search to React Developer roles', 30)).toBe('narrow the search to React…')
  // One long word: cut inside it rather than drop almost everything.
  expect(shorten('x'.repeat(40), 10)).toBe(`${'x'.repeat(9)}…`)
})

describe('isVerified', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')
  // Same normalization collectPages applies to fetched text.
  const page = (url: string, text = '', retrievedAt = now) => ({
    url,
    text: text.toLowerCase().replace(/\s+/g, ' '),
    retrievedAt,
  })

  test('the vacancy page itself, fetched fresh', () => {
    expect(isVerified({ url: 'https://acme.com/jobs/1' }, [page('https://ACME.com/jobs/1/')], now)).toBe(true)
  })

  test('a listing on the same host that links the vacancy by its id, relatively or in full', () => {
    const job = { url: 'https://djinni.co/jobs/841234-senior-react' }
    expect(isVerified(job, [page('https://djinni.co/jobs/', 'see /jobs/841234-senior-react/ for more')], now)).toBe(true)
    expect(isVerified(job, [page('https://djinni.co/jobs/', '<a href="https://djinni.co/jobs/841234-senior-react">')], now)).toBe(
      true,
    )
    // An absolute link names its host, so a page elsewhere vouches for it too.
    expect(isVerified(job, [page('https://jobs.dou.ua/feed', 'https://djinni.co/jobs/841234-senior-react')], now)).toBe(true)
    // An id in the query (Greenhouse's gh_jid) names the vacancy as well.
    const greenhouse = { url: 'https://acme.com/careers?gh_jid=4521' }
    expect(isVerified(greenhouse, [page('https://acme.com/careers', 'open: /careers?gh_jid=4521 react')], now)).toBe(true)
  })

  test('a title alone, a generic path or a longer link does not verify an invented URL', () => {
    const invented = { url: 'https://djinni.co/jobs/999999-senior-react' }
    // Regression: a real title from a listing used to verify any URL the model put next to it.
    const listing = page('https://djinni.co/jobs/?q=react', 'list: Senior Front-end Developer (React) · Remote')
    expect(isVerified(invented, [listing], now)).toBe(false)
    // /vacancies is in the menu of every page on the site: it names no vacancy.
    const generic = { url: 'https://jobs.dou.ua/vacancies' }
    expect(isVerified(generic, [page('https://jobs.dou.ua/companies/acme', 'menu: /vacancies/ · /companies/')], now)).toBe(false)
    const slug = { url: 'https://career.sigma.software/vacancies/senior-react' }
    expect(isVerified(slug, [page('https://career.sigma.software/vacancies', '/vacancies/senior-react')], now)).toBe(false)
    // /jobs/1 is only the start of /jobs/12 and /jobs/1-x.
    const short = { url: 'https://acme.com/jobs/1' }
    expect(isVerified(short, [page('https://acme.com/jobs', 'see /jobs/12 and /jobs/1-x and /jobs/1_y')], now)).toBe(false)
    // A relative link on another host points at that host's page, not this one.
    expect(isVerified(short, [page('https://other.com/list', 'see /jobs/1 now')], now)).toBe(false)
  })

  test('a Djinni link with a rewritten slug is matched by its id', () => {
    // Real listing links: one slug ends in "-", one is cut off mid-word.
    const listing = page(
      'https://djinni.co/jobs/?all_keywords=qa',
      '(https://djinni.co/jobs/856433-senior-software-development-engineer-in-test-/) (/jobs/852548-qa-engineer-mobile-web-fint/)',
    )
    // The model dropped the trailing "-" and finished the cut-off word; both URLs redirect to the vacancy.
    expect(
      isVerified({ url: 'https://djinni.co/jobs/856433-senior-software-development-engineer-in-test' }, [listing], now),
    ).toBe(true)
    expect(isVerified({ url: 'https://djinni.co/jobs/852548-qa-engineer-mobile-web-fintech' }, [listing], now)).toBe(true)
    // The vacancy page itself, opened under its own slug.
    const own = page('https://djinni.co/jobs/852548-qa-engineer-mobile-web-fint/', 'QA Engineer')
    expect(isVerified({ url: 'https://djinni.co/jobs/852548-qa-engineer-mobile-web-fintech' }, [own], now)).toBe(true)

    // A bare id is a 404 on Djinni, another id is another vacancy, and a relative link on another host is not this one.
    expect(isVerified({ url: 'https://djinni.co/jobs/852548' }, [listing], now)).toBe(false)
    expect(isVerified({ url: 'https://djinni.co/jobs/85254-qa-engineer' }, [listing], now)).toBe(false)
    expect(isVerified({ url: 'https://djinni.co/jobs/52548-qa-engineer' }, [listing], now)).toBe(false)
    const elsewhere = page('https://jobs.dou.ua/feed', 'see /jobs/852548-qa-engineer-mobile-web-fint/')
    expect(isVerified({ url: 'https://djinni.co/jobs/852548-qa-engineer' }, [elsewhere], now)).toBe(false)
    // Other sites, and links with a query, match in full, as before.
    expect(isVerified({ url: 'https://acme.com/jobs/7-qa' }, [page('https://acme.com/jobs', '/jobs/7-dev')], now)).toBe(false)
    expect(isVerified({ url: 'https://djinni.co/jobs/7-qa?ref=1' }, [page('https://djinni.co/jobs', '/jobs/7-dev')], now)).toBe(
      false,
    )
    const tracked = { url: 'https://acme.com/jobs/7-qa?ref=1' }
    expect(isVerified(tracked, [page('https://acme.com/jobs', '/jobs/7-qa?ref=2')], now)).toBe(false)
    expect(isVerified(tracked, [page('https://acme.com/jobs', 'see /jobs/7-qa?ref=1')], now)).toBe(true)
  })

  test('stale pages and pages without the job do not count', () => {
    const job = { url: 'https://acme.com/jobs/1' }
    const fourDaysAgo = now - 4 * 24 * 60 * 60 * 1000
    expect(isVerified(job, [page('https://acme.com/jobs/1', '', fourDaysAgo)], now)).toBe(false)
    expect(isVerified(job, [page('https://acme.com/jobs', 'see /jobs/1', fourDaysAgo)], now)).toBe(false)
    expect(isVerified(job, [page('https://acme.com/jobs', 'nothing here')], now)).toBe(false)
    expect(isVerified(job, [page('not a url', 'nothing')], now)).toBe(false)
    expect(isVerified(job, [], now)).toBe(false)
  })
})

test('acceptJobs keeps a valid publication date and drops anything else', () => {
  const { jobs } = acceptJobs(
    [
      job('https://jobs.dou.ua/a', { postedAt: '2026-11-28' }),
      job('https://jobs.dou.ua/b', { postedAt: '3 days ago' }),
      job('https://jobs.dou.ua/c'),
    ],
    on('jobs.dou.ua'),
    new Set(),
  )
  expect(jobs.map(j => j.postedAt)).toEqual(['2026-11-28', null, null])
})

test('with only the Top-50 source, DOU jobs of other companies are rejected', () => {
  const target = { host: 'jobs.dou.ua', url: 'https://jobs.dou.ua', top50: ['softserve'] }
  const { jobs, rejected } = acceptJobs(
    [job('https://jobs.dou.ua/companies/softserve/vacancies/1/'), job('https://jobs.dou.ua/companies/small-co/vacancies/2/')],
    [target],
    new Set(),
  )
  expect(jobs.map(j => j.url)).toEqual(['https://jobs.dou.ua/companies/softserve/vacancies/1'])
  expect(rejected).toBe(1)
})

describe('recheck at the end of a run', () => {
  const vacancy = (url: string) => ({ ...job(url), location: null, remote: null, seniority: null, salary: null, postedAt: null })
  const page = (url: string) => ({ url, text: '', retrievedAt: Date.now() })

  test('save_jobs keeps only what is left of the 150-job limit and says the limit is reached', () => {
    const run = newRun(on('jobs.dou.ua'))
    for (let i = 0; i < 148; i++) run.seen.add(`https://jobs.dou.ua/old/${i}`)
    const events: SearchEvent[] = []
    const jobs = [1, 2, 3].map(i => vacancy(`https://jobs.dou.ua/v/${i}`))
    expect(saveJobs({ jobs }, run, e => events.push(e))).toBe(
      'Saved 2. Total saved in this run: 2. The job limit for this run is reached.',
    )
    expect(run.saved.map(j => j.url)).toEqual(['https://jobs.dou.ua/v/1', 'https://jobs.dou.ua/v/2'])
    expect(run.seen.size).toBe(150)
    expect(saveJobs({ jobs }, run, () => {})).toBe('Saved 0. Total saved in this run: 2. The job limit for this run is reached.')
  })

  test('with a provider that reads pages, a job no page vouches for loses its date', () => {
    const dated = (url: string) => ({ ...vacancy(url), postedAt: '2026-12-02' })
    const jobs = [dated('https://jobs.dou.ua/v/1'), dated('https://jobs.dou.ua/v/2')]
    const reads = newRun(on('jobs.dou.ua'), [], true)
    reads.pages.push(page('https://jobs.dou.ua/v/1'))
    // The agent is told which of its jobs no page shows, by position in the call, to open their pages.
    expect(saveJobs({ jobs: [vacancy('https://evil.example.org/x'), ...jobs] }, reads, () => {})).toBe(
      'Saved 2. Not confirmed 1 (#3 in this call): no page you fetched in this run shows them, and search results do not count. Open their vacancy pages before you finish. Rejected 1 (invalid or not on an allowed source). Total saved in this run: 2.',
    )
    expect(reads.saved.map(j => [j.verified, j.postedAt])).toEqual([
      [true, '2026-12-02'],
      [false, null],
    ])
    // Djinni listings show no dates: a Djinni job keeps one only if its own page was opened.
    const djinni = newRun(on('djinni.co'), [], true)
    djinni.pages.push({
      ...page('https://djinni.co/jobs/?all_keywords=Sales'),
      text: 'djinni.co/jobs/111-a djinni.co/jobs/222-b',
    })
    djinni.pages.push(page('https://djinni.co/jobs/222-b-renamed/'))
    saveJobs({ jobs: [dated('https://djinni.co/jobs/111-a'), dated('https://djinni.co/jobs/222-b')] }, djinni, () => {})
    expect(djinni.saved.map(j => [j.verified, j.postedAt])).toEqual([
      [true, null],
      [true, '2026-12-02'],
    ])
    // A provider that reports only which pages it opened leaves most jobs unconfirmed: their dates stay.
    const blind = newRun(on('jobs.dou.ua'))
    expect(saveJobs({ jobs }, blind, () => {})).toBe('Saved 2. Total saved in this run: 2.')
    expect(blind.saved.map(j => j.postedAt)).toEqual(['2026-12-02', '2026-12-02'])
  })

  test('web3.career jobs never keep a date: its ages count from the last repost', () => {
    const dated = (url: string) => ({ ...vacancy(url), postedAt: '2026-12-02' })
    const web3 = 'https://web3.career/senior-engineer-golang-bitpanda/156264'
    const solana = 'https://jobs.solana.com/companies/rain/jobs/98962437-senior-security-engineer'
    // Opened and verified, with either kind of provider: still no date for web3.career, Solana keeps its own.
    for (const readsPages of [true, false]) {
      const run = newRun(on('web3.career', 'jobs.solana.com'), [], readsPages)
      run.pages.push(page(web3), page(solana))
      saveJobs({ jobs: [dated(web3), dated(solana)] }, run, () => {})
      expect(run.saved.map(j => [j.verified, j.postedAt])).toEqual([
        [true, null],
        [true, '2026-12-02'],
      ])
    }
  })

  test('a job saved before its page was opened is verified at the end', () => {
    const run = newRun(on('jobs.dou.ua'))
    const events: SearchEvent[] = []
    saveJobs({ jobs: [vacancy('https://jobs.dou.ua/v/1'), vacancy('https://jobs.dou.ua/v/2')] }, run, e => events.push(e))
    expect(run.saved.map(j => j.verified)).toEqual([false, false])

    run.pages.push(page('https://jobs.dou.ua/v/2'))
    events.length = 0
    recheck(run, e => events.push(e))
    expect(events).toEqual([
      { type: 'verified', urls: ['https://jobs.dou.ua/v/2'] },
      { type: 'log', text: uk.agent.rechecked(1), tone: 'ok' },
    ])
    expect(run.saved.map(j => j.verified)).toEqual([false, true])

    // Nothing new to verify: no events, and a job verified once is not reported again.
    events.length = 0
    recheck(run, e => events.push(e))
    expect(events).toEqual([])
  })

  test('counts the known jobs the agent met on a page and left alone', () => {
    const run = newRun(on('jobs.dou.ua'), ['https://jobs.dou.ua/v/1', 'https://jobs.dou.ua/v/2', 'https://jobs.dou.ua/v/3'])
    // A listing links to the first two; the agent saved the second again anyway; the third was not met at all.
    run.pages.push({ ...page('https://jobs.dou.ua/vacancies'), text: 'href="/v/1" href="/v/2"' })
    saveJobs({ jobs: [vacancy('https://jobs.dou.ua/v/2')] }, run, () => {})
    const events: SearchEvent[] = []
    recheck(run, e => events.push(e))
    expect(events).toEqual([{ type: 'known', count: 1 }])
  })
})

test('citedSources keeps http(s) pages once each, names untitled ones by host and stops at 8', () => {
  expect(
    citedSources(
      [
        { url: 'https://jobs.dou.ua/a', title: ' DOU: React ' },
        { url: 'https://jobs.dou.ua/a', title: 'again' },
        { url: 'javascript:alert(1)', title: 'x' },
        { url: 'http://', title: 'broken' },
        { url: 42, title: 'not a string' },
        { url: 'https://djinni.co/jobs/1' },
      ],
      ['jobs.dou.ua', 'djinni.co'],
    ),
  ).toEqual([
    { url: 'https://jobs.dou.ua/a', title: 'DOU: React' },
    { url: 'https://djinni.co/jobs/1', title: 'djinni.co' },
  ])
  const many = Array.from({ length: 12 }, (_, i) => ({ url: `https://jobs.dou.ua/${i}`, title: `t${i}` }))
  expect(citedSources(many, ['jobs.dou.ua'])).toHaveLength(8)
})

test('citedSources links only valid pages on the allowed domains, normalized', () => {
  expect(
    citedSources(
      [
        { url: 'https://evil.example.org/x', title: 'off the sources' },
        { url: 'https://notdjinni.co/x', title: 'suffix only' },
        { url: 'https://192.168.0.1/x', title: 'an IP' },
        { url: `https://djinni.co/jobs/?q=${'a'.repeat(300)}`, title: 'long query' },
        { url: 'https://www.djinni.co/jobs/2/?utm_source=x#top', title: 'subdomain' },
      ],
      ['djinni.co'],
    ),
  ).toEqual([{ url: 'https://www.djinni.co/jobs/2', title: 'subdomain' }])
})

test('hybrid work is not remote; the place is written in the interface language', () => {
  const { remote, location } = SAVE_JOBS.schema.properties.jobs.items.properties
  expect(remote.description).toContain('false for office or hybrid work with office days')
  // Tests run in Ukrainian; DOU's Ukrainian places used to show as they were in the English interface.
  expect(location.description).toBe('City or country of the vacancy in Ukrainian, translated if the page uses another language')
})
