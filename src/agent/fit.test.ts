import { expect, test } from 'vitest'
import { fitSystem, isJobPage } from './fit.ts'

const job = { url: 'https://jobs.dou.ua/companies/acme/vacancies/1/' }

test('only the vacancy page itself counts, after the same normalization as saved jobs', () => {
  expect(isJobPage('https://jobs.dou.ua/companies/acme/vacancies/1/?utm_source=x', job)).toBe(true)
  expect(isJobPage('https://jobs.dou.ua/companies/acme/vacancies/', job)).toBe(false)
  expect(isJobPage('https://jobs.dou.ua/companies/acme/vacancies/12/', job)).toBe(false)
})

test('a page without a URL (OpenAI reports none for some opens) or with a bad one is not the vacancy', () => {
  expect(isJobPage(null, job)).toBe(false)
  expect(isJobPage(undefined, job)).toBe(false)
  expect(isJobPage('', job)).toBe(false)
  expect(isJobPage('http://127.0.0.1/companies/acme/vacancies/1/', job)).toBe(false)
})

test('"N+ years with X" counts as had when the profile lists X and enough years in the role', () => {
  expect(fitSystem('with web_fetch')).toContain('"N+ years with X" is "have" when the profile lists X')
})
