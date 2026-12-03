import assert from 'node:assert/strict'
import { expect, test } from 'vitest'
import { uk } from '../locales/uk.ts'
import { classifySource, parseUrl, sanitizeJob } from './validate.ts'

const v = uk.validate
// [input, kind, reason when refused]
const kinds: [string, 'url' | 'name' | 'bad', string?][] = [
  ['https://career.sigma.software/', 'url'],
  ['macpaw.com/careers', 'url'],
  ['HTTPS://Career.Sigma.Software/Vacancies/', 'url'],
  ['https://xn--80ak6aa92e.com', 'url'],
  ['192.168.0.1', 'bad', v.ip],
  ['10.0.0.1/careers', 'bad', v.ip],
  ['127.0.0.1:8080', 'bad', v.port],
  ['Sigma', 'name'],
  ['EPAM Systems', 'name'],
  ["Levi's & Co.", 'name'],
  ['Київстар', 'name'],
  ['http://192.168.0.1', 'bad', v.ip],
  ['http://[::1]/', 'bad', v.ip],
  ['https://[2001:db8::1]/jobs', 'bad', v.ip],
  ['http://localhost', 'bad', v.domain],
  ['localhost:3000', 'bad', v.port],
  ['host:8080', 'bad', v.port],
  ['macpaw.com:8080/jobs', 'bad', v.port],
  ['router.local', 'bad', v.private],
  ['javascript:alert(1)', 'bad', v.protocol],
  ['data:text/html,hi', 'bad', v.protocol],
  ['file:///etc/passwd', 'bad', v.protocol],
  ['ftp://x.com', 'bad', v.protocol],
  ['https://user:pw@evil.com', 'bad', v.credentials],
  ['https://evil.com:8080', 'bad', v.port],
  ['<script>', 'bad', v.badName],
  ['x', 'bad', v.badName],
  ['a'.repeat(201), 'bad', v.tooLong],
]

for (const [input, kind, reason] of kinds) {
  test(`${input.slice(0, 40)} → ${kind}`, () => {
    const result = classifySource(input)
    assert.equal(result.kind, kind)
    assert.equal(result.kind === 'bad' ? result.reason : undefined, reason)
  })
}

test('normalizes URLs: lowercase host, no query, fragment or trailing slash; the scheme is kept', () => {
  assert.deepEqual(classifySource('https://Jobs.Lever.co/grammarly/?utm=1#top'), {
    kind: 'url',
    url: 'https://jobs.lever.co/grammarly',
    host: 'jobs.lever.co',
  })
  assert.deepEqual(parseUrl('http://old-site.com.ua/jobs/'), { url: 'http://old-site.com.ua/jobs', host: 'old-site.com.ua' })
})

test('accepts punycode TLDs such as .укр', () => {
  assert.deepEqual(parseUrl('https://робота.укр/вакансії'), {
    url: 'https://xn--80ab2bbhp.xn--j1amh/%D0%B2%D0%B0%D0%BA%D0%B0%D0%BD%D1%81%D1%96%D1%97',
    host: 'xn--80ab2bbhp.xn--j1amh',
  })
})

test('rejects reserved and private-use domains', async () => {
  const { uk } = await import('../locales/uk.ts')
  for (const host of ['router.home.arpa', 'abc.onion', 'box.localdomain'])
    assert.equal(parseUrl(`https://${host}`), uk.validate.private)
})

test('keepQuery keeps vacancy ids but drops utm params', () => {
  assert.deepEqual(parseUrl('https://boards.greenhouse.io/acme/jobs?gh_jid=42&utm_source=x#apply', { keepQuery: true }), {
    url: 'https://boards.greenhouse.io/acme/jobs?gh_jid=42',
    host: 'boards.greenhouse.io',
  })
})

test('rejection reasons', () => {
  const reason = (v: string) => {
    const r = classifySource(v)
    return r.kind === 'bad' ? r.reason : r.kind
  }
  assert.equal(reason('   '), 'Порожнє значення')
  assert.equal(reason('http://'), 'Некоректне посилання')
  assert.equal(reason('https://under_score.com'), 'Некоректний домен')
  assert.equal(reason('https://intranet.corp'), 'Внутрішні адреси не підтримуються')
})

test('parseUrl: root path, kept query without utm, plain value without scheme', () => {
  assert.deepEqual(parseUrl('jobs.dou.ua/'), { url: 'https://jobs.dou.ua', host: 'jobs.dou.ua' })
  assert.deepEqual(parseUrl('https://a.com/?utm_source=x', { keepQuery: true }), { url: 'https://a.com', host: 'a.com' })
  assert.equal(parseUrl('mailto:x@y.com'), 'Дозволені лише посилання http(s)')
})

test('rejects overlong URLs, paths and query strings', async () => {
  const { uk } = await import('../locales/uk.ts')
  assert.equal(parseUrl(`https://a.com/${'p'.repeat(600)}`), uk.validate.tooLong)
  assert.equal(parseUrl(`https://a.com/${'p'.repeat(320)}`), uk.validate.tooLong)
  assert.equal(parseUrl(`https://a.com/job?d=${'x'.repeat(250)}`, { keepQuery: true }), uk.validate.tooLong)
  // Without keepQuery the query is dropped, so its length does not matter.
  assert.deepEqual(parseUrl(`https://a.com/job?d=${'x'.repeat(250)}`), { url: 'https://a.com/job', host: 'a.com' })
})

test('sanitizeJob marks a cut title with an ellipsis and drops the dangling dash', () => {
  const title = `${'a'.repeat(136)} — b fully remote`
  const job = sanitizeJob({ url: 'https://djinni.co/jobs/1', title, company: 'Acme' })
  assert.equal(job?.title, `${'a'.repeat(136)}…`)
  assert.equal(sanitizeJob({ url: 'https://djinni.co/jobs/1', title: ' Dev ', company: 'Acme' })?.title, 'Dev')
})

test('text cuts by characters, so an emoji is never split', async () => {
  const { text } = await import('./validate.ts')
  expect(text('ab🚀cdef', 4)).toBe('ab🚀…')
  expect(text('🚀🚀🚀', 3)).toBe('🚀🚀🚀')
  expect(text('🚀🚀🚀🚀', 3)).toBe('🚀🚀…')
})

test('a bare IPv4 is refused as an IP, not taken as a company name', () => {
  assert.deepEqual(classifySource('192.168.0.1'), { kind: 'bad', reason: uk.validate.ip })
})

test('a salary needs a number: placeholders the model writes instead become null', () => {
  const job = (salary: unknown) => sanitizeJob({ url: 'https://djinni.co/jobs/1', title: 'Dev', company: 'Acme', salary })?.salary
  expect(job('$3000–4500')).toBe('$3000–4500')
  expect(job('до $700')).toBe('до $700')
  expect(job('$$$$ (range shown on Djinni)')).toBeNull()
  expect(job('$$$')).toBeNull()
  expect(job('competitive')).toBeNull()
  expect(job(null)).toBeNull()
})

test('a placeholder instead of the employer becomes an empty company; real names stay', () => {
  const company = (name: unknown, url = 'https://djinni.co/jobs/1') => sanitizeJob({ url, title: 'Dev', company: name })?.company
  expect(company('Djinni (listing)')).toBe('')
  expect(company('DOU (listing)', 'https://jobs.dou.ua/vacancies/1')).toBe('')
  expect(company('Unknown')).toBe('')
  expect(company('N/A')).toBe('')
  expect(company('Not specified')).toBe('')
  expect(company('Company (hidden)')).toBe('')
  expect(company(undefined)).toBe('')
  // The board's own vacancies, and names with a note in brackets, are real.
  expect(company('Djinni')).toBe('Djinni')
  expect(company('DOU', 'https://jobs.dou.ua/vacancies/1')).toBe('DOU')
  expect(company('SoftServe (Kyiv)')).toBe('SoftServe (Kyiv)')
  expect(company('Unknown Worlds')).toBe('Unknown Worlds')
})

test('parseUrl drops click-tracking keys, so one vacancy is one tracker entry; keys a vacancy needs stay', () => {
  const clean = (u: string) => (parseUrl(u, { keepQuery: true }) as { url: string }).url
  expect(clean('https://jobs.dou.ua/companies/universe/vacancies/377190/?from=widget_company')).toBe(
    'https://jobs.dou.ua/companies/universe/vacancies/377190',
  )
  expect(clean('https://jobs.dou.ua/companies/owox/vacancies/379795/?from=rs')).toBe(
    'https://jobs.dou.ua/companies/owox/vacancies/379795',
  )
  expect(clean('https://boards.greenhouse.io/acme/jobs?gh_jid=42&gh_src=abc&ref=x&fbclid=1&_hsenc=2')).toBe(
    'https://boards.greenhouse.io/acme/jobs?gh_jid=42',
  )
  expect(clean('https://a.com/job?id=7&vacancy=3&fromage=1')).toBe('https://a.com/job?id=7&vacancy=3&fromage=1')
})

test('sanitizeJob keeps one level per vacancy, whatever the model wrote', () => {
  const level = (seniority: unknown) => sanitizeJob({ url: 'https://djinni.co/jobs/1', title: 'A', seniority })?.seniority
  // Spellings seen in real runs.
  expect(level('Middle')).toBe('middle')
  expect(level('middle+')).toBe('middle')
  expect(level('senior/lead')).toBe('senior')
  expect(level('junior/middle')).toBe('junior')
  expect(level('middle-senior')).toBe('middle')
  expect(level('Strong Middle')).toBe('middle')
  expect(level('head')).toBe('lead')
  expect(level('Trainee')).toBe('intern')
  expect(level('mid-level')).toBe('middle')
  expect(level('any')).toBeNull()
  expect(level('  ')).toBeNull()
  expect(level(3)).toBeNull()
})
