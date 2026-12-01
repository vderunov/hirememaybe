import { afterEach, describe, expect, test, vi } from 'vitest'
import { en } from './locales/en.ts'
import { uk } from './locales/uk.ts'

const fresh = async () => {
  vi.resetModules()
  return import('./i18n.ts')
}

afterEach(() => vi.unstubAllGlobals())

describe('language selection', () => {
  test('defaults to Ukrainian', async () => {
    const { lang, t } = await fresh()
    expect(lang).toBe('uk')
    expect(t.locale).toBe('uk')
  })

  test('uses English when saved', async () => {
    localStorage.setItem('hmm:v1:lang', 'en')
    const { lang, t } = await fresh()
    expect(lang).toBe('en')
    expect(t.locale).toBe('en')
  })

  test('ignores unknown saved values', async () => {
    localStorage.setItem('hmm:v1:lang', 'de')
    expect((await fresh()).lang).toBe('uk')
  })

  test('falls back to Ukrainian when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect((await fresh()).lang).toBe('uk')
  })

  test('falls back to Ukrainian without localStorage (Node)', async () => {
    vi.stubGlobal('localStorage', undefined)
    expect((await fresh()).lang).toBe('uk')
  })

  test('setLang saves the choice and reloads', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const { setLang } = await fresh()
    setLang('en')
    expect(localStorage.getItem('hmm:v1:lang')).toBe('en')
    expect(reload).toHaveBeenCalledOnce()
  })

  test('setLang to the current language does nothing', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const { setLang } = await fresh()
    setLang('uk')
    expect(reload).not.toHaveBeenCalled()
    expect(localStorage.getItem('hmm:v1:lang')).toBeNull()
  })
})

// Sample arguments for dictionary functions, by parameter count; enough to run every branch.
const samples: unknown[][] = [[0], [1], [2], [5], [12], [21]]
const sampleCalls = (fn: (...args: never[]) => unknown) => {
  if (fn.length === 3)
    return [
      [0, 0, 0],
      [1, 2, 3],
    ]
  if (fn.length === 0) return [[], [404]]
  return [...samples, ['Senior React'], ['https://djinni.co/jobs/1']]
}

function walk(a: unknown, b: unknown, path: string) {
  expect(typeof b, `${path}: type differs between uk and en`).toBe(typeof a)
  if (Array.isArray(a)) {
    expect(Array.isArray(b), path).toBe(true)
    expect((b as unknown[]).length, `${path}: length`).toBe(a.length)
    for (const [i, v] of a.entries()) walk(v, (b as unknown[])[i], `${path}[${i}]`)
  } else if (typeof a === 'function') {
    for (const args of sampleCalls(a as () => unknown)) {
      for (const [fn, name] of [
        [a, 'uk'],
        [b, 'en'],
      ] as const) {
        const out = (fn as (...x: unknown[]) => unknown)(...args)
        expect(typeof out, `${name}.${path}(${args})`).toBe('string')
        expect((out as string).length, `${name}.${path}(${args}) is empty`).toBeGreaterThan(0)
      }
    }
  } else if (a && typeof a === 'object') {
    expect(Object.keys(b as object).sort(), `${path}: keys`).toEqual(Object.keys(a).sort())
    for (const key of Object.keys(a))
      walk((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`)
  } else {
    expect(String(b).length, `${path}: empty in en`).toBeGreaterThan(0)
  }
}

test('en has every key of uk, with the same shape, and no empty strings', () => {
  walk(uk, en, 't')
})

test('plural-aware strings pick the right Ukrainian form', () => {
  expect(uk.results.foundAfter(1)).toBe(' вакансію')
  expect(uk.results.foundAfter(3)).toBe(' вакансії')
  expect(uk.results.foundAfter(11)).toBe(' вакансій')
  expect(uk.errors.api()).toBe('Помилка API. Спробуй ще раз.')
  expect(uk.errors.api(500)).toContain('(500)')
  expect(uk.errors.api(400, 'bad tool')).toBe('Помилка API (400): bad tool. Спробуй ще раз.')
  expect(en.errors.api(400, 'bad tool')).toBe('API error (400): bad tool. Try again.')
  expect(uk.agent.saved(2, 1)).toBe('✓ Збережено 2 вакансії (не перевірено: 1)')
  expect(en.agent.saved(2, 1)).toBe('✓ Saved 2 jobs (unverified: 1)')
  expect(en.agent.saved(1)).toBe('✓ Saved 1 job')
  expect(uk.tracker.imported(1, 0, 0)).not.toContain(uk.tracker.imported(1, 0, 2).slice(-20))
})

test('unconfirmed company names: singular uses її, plural їх', () => {
  expect(uk.run.unconfirmed(1)).toBe('1 назву компанії не підтверджено — її пропущу.')
  expect(uk.run.unconfirmed(3)).toBe('3 назви компаній не підтверджено — їх пропущу.')
})

test('profile read results in both languages', () => {
  expect(uk.criteria.profileUpdated('LinkedIn', 3)).toContain('нових навичок — 3')
  expect(uk.criteria.profileUpdated('LinkedIn', 0)).toContain('нових навичок немає')
  expect(en.criteria.profileUpdated('LinkedIn', 3)).toContain('new skills: 3')
  expect(en.criteria.profileUpdated('LinkedIn', 0)).toContain('no new skills')
})

test('Top-50 company count agrees with the number', () => {
  expect(uk.sources.top50Sub('літо 2026', 21)).toContain('21 компанія')
  expect(uk.sources.top50Sub('літо 2026', 49)).toContain('49 компаній')
  expect(en.sources.top50Sub('summer 2026', 1)).toContain('1 company')
  expect(en.sources.top50Sub('summer 2026', 49)).toContain('49 companies')
})

test('completion announcement in both languages', () => {
  expect(uk.results.announceDone(2)).toBe('Пошук завершено: знайдено 2 вакансії.')
  expect(en.results.announceDone(1)).toBe('Search finished: 1 job found.')
})
