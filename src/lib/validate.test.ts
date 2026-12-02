import assert from 'node:assert/strict'
import { expect, test } from 'vitest'
import { uk } from '../locales/uk.ts'
import { classifySource, parseUrl, sanitizeJob } from './validate.ts'

const kinds: [string, 'url' | 'name' | 'bad'][] = [
  ['https://career.sigma.software/', 'url'],
  ['macpaw.com/careers', 'url'],
  ['HTTPS://Career.Sigma.Software/Vacancies/', 'url'],
  ['https://xn--80ak6aa92e.com', 'url'],
  ['192.168.0.1', 'bad'],
  ['10.0.0.1/careers', 'bad'],
  ['127.0.0.1:8080', 'bad'],
  ['Sigma', 'name'],
  ['EPAM Systems', 'name'],
  ["Levi's & Co.", 'name'],
  ['Київстар', 'name'],
  ['http://192.168.0.1', 'bad'],
  ['http://[::1]/', 'bad'],
  ['http://localhost', 'bad'],
  ['localhost:3000', 'bad'],
  ['router.local', 'bad'],
  ['javascript:alert(1)', 'bad'],
  ['data:text/html,hi', 'bad'],
  ['file:///etc/passwd', 'bad'],
  ['ftp://x.com', 'bad'],
  ['https://user:pw@evil.com', 'bad'],
  ['https://evil.com:8080', 'bad'],
  ['<script>', 'bad'],
  ['x', 'bad'],
  ['a'.repeat(201), 'bad'],
]

for (const [input, kind] of kinds) {
  test(`${input.slice(0, 40)} → ${kind}`, () => assert.equal(classifySource(input).kind, kind))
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
