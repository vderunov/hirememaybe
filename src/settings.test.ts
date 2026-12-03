import { expect, test, vi } from 'vitest'
import {
  keyFor,
  lastModel,
  loadKey,
  loadSettings,
  MODELS,
  markChecked,
  providerOf,
  providerOfKey,
  saveKey,
  saveModel,
  wasChecked,
} from './settings.ts'

const CLAUDE = 'hmm:v1:key:anthropic'
const OPENAI = 'hmm:v1:key:openai'

test('defaults: no key, not remembered, Sonnet 5.5', () => {
  expect(loadSettings()).toEqual({ apiKey: '', remember: false, model: 'claude-sonnet-5-5' })
  expect(MODELS[0].id).toBe('claude-sonnet-5-5')
})

test('key goes to sessionStorage unless remembered', () => {
  saveKey('anthropic', 'sk-ant-1', false)
  expect(sessionStorage.getItem(CLAUDE)).toBe('sk-ant-1')
  expect(localStorage.getItem(CLAUDE)).toBeNull()
  expect(loadSettings()).toMatchObject({ apiKey: 'sk-ant-1', remember: false })
})

test('"remember" moves every provider’s key to localStorage and back', () => {
  saveKey('openai', 'sk-proj-1', false)
  saveKey('anthropic', 'sk-ant-1', true)
  expect(localStorage.getItem(CLAUDE)).toBe('sk-ant-1')
  expect(localStorage.getItem(OPENAI)).toBe('sk-proj-1')
  expect(sessionStorage.getItem(OPENAI)).toBeNull()
  expect(loadSettings()).toMatchObject({ apiKey: 'sk-ant-1', remember: true })

  saveKey('anthropic', 'sk-ant-1', false)
  expect(localStorage.getItem(CLAUDE)).toBeNull()
  expect(localStorage.getItem(OPENAI)).toBeNull()
  expect(sessionStorage.getItem(CLAUDE)).toBe('sk-ant-1')
  expect(sessionStorage.getItem(OPENAI)).toBe('sk-proj-1')
})

test('each provider keeps its own key; the model picks which one loads', () => {
  saveKey('anthropic', 'sk-ant-1', false)
  saveKey('openai', 'sk-proj-1', false)
  expect(loadKey('anthropic')).toBe('sk-ant-1')
  expect(loadKey('openai')).toBe('sk-proj-1')
  saveModel('gpt-6.2-sol')
  expect(loadSettings()).toMatchObject({ apiKey: 'sk-proj-1', model: 'gpt-6.2-sol' })
})

test('an empty key clears it from both storages, and only that provider’s', () => {
  saveKey('openai', 'sk-proj-1', true)
  saveKey('anthropic', 'sk-ant-1', true)
  saveKey('anthropic', '', true)
  expect(localStorage.getItem(CLAUDE)).toBeNull()
  expect(sessionStorage.getItem(CLAUDE)).toBeNull()
  expect(loadKey('openai')).toBe('sk-proj-1')
})

test.each([
  ['localStorage', localStorage],
  ['sessionStorage', sessionStorage],
])('the key saved before OpenAI (in %s) becomes the Claude key, in the same storage', (_, storage) => {
  storage.setItem('hmm:v1:apiKey', 'sk-ant-old')
  expect(loadSettings().apiKey).toBe('sk-ant-old')
  expect(storage.getItem(CLAUDE)).toBe('sk-ant-old')
  expect(storage.getItem('hmm:v1:apiKey')).toBeNull()
})

test('model choice is saved; unknown stored model falls back to the default', () => {
  saveModel('claude-haiku-5-5')
  expect(loadSettings().model).toBe('claude-haiku-5-5')
  localStorage.setItem('hmm:v1:model', 'gpt-whatever')
  expect(loadSettings().model).toBe('claude-sonnet-5-5')
})

test('each provider remembers its last model; nothing saved or another provider’s model gives the default', () => {
  expect(lastModel('openai')).toBe('gpt-6.2-sol')
  saveModel('gpt-6-luna')
  saveModel('claude-opus-5-5')
  expect(lastModel('openai')).toBe('gpt-6-luna')
  expect(lastModel('anthropic')).toBe('claude-opus-5-5')
  localStorage.setItem('hmm:v1:model:openai', 'claude-haiku-5-5')
  expect(lastModel('openai')).toBe('gpt-6.2-sol')
})

test('providerOf and providerOfKey', () => {
  expect(providerOf('gpt-6-luna')).toBe('openai')
  expect(providerOf('claude-opus-5-5')).toBe('anthropic')
  expect(providerOfKey('sk-ant-api03-x')).toBe('anthropic')
  expect(providerOfKey('sk-proj-x')).toBe('openai')
  expect(providerOfKey('sk-x')).toBe('openai')
  expect(providerOfKey('AIza-x')).toBeNull()
})

test('keyFor withholds a key that belongs to the other provider', () => {
  expect(keyFor('sk-ant-x', 'anthropic')).toBe('sk-ant-x')
  expect(keyFor('sk-ant-x', 'openai')).toBe('')
  expect(keyFor('sk-proj-x', 'anthropic')).toBe('')
  expect(keyFor('sk-proj-x', 'openai')).toBe('sk-proj-x')
  // Unknown prefixes may still be tried.
  expect(keyFor('AIza-x', 'anthropic')).toBe('AIza-x')
})

test('blocked storage (SecurityError on every call): defaults load, saves do nothing, nothing throws', () => {
  const blocked = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  }
  for (const method of ['getItem', 'setItem', 'removeItem'] as const)
    vi.spyOn(Storage.prototype, method).mockImplementation(blocked)
  expect(loadSettings()).toEqual({ apiKey: '', remember: false, model: 'claude-sonnet-5-5' })
  expect(loadKey('openai')).toBe('')
  expect(() => saveKey('anthropic', 'sk-ant-1', true)).not.toThrow()
  expect(() => saveKey('anthropic', 'sk-ant-1', false)).not.toThrow()
  expect(() => saveModel('gpt-6.2-sol')).not.toThrow()
})

test('storage that reads but refuses writes keeps the stored settings readable', () => {
  localStorage.setItem('hmm:v1:model', 'claude-haiku-5-5')
  localStorage.setItem(CLAUDE, 'sk-ant-1')
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  })
  expect(() => saveModel('gpt-6.2-sol')).not.toThrow()
  expect(() => saveKey('openai', 'sk-proj-1', true)).not.toThrow()
  expect(loadSettings()).toEqual({ apiKey: 'sk-ant-1', remember: false, model: 'claude-haiku-5-5' })
})

test('a checked key is remembered per model, as a hash of the model and the key', () => {
  expect(wasChecked('claude-sonnet-5-5', 'sk-ant-1')).toBe(false)
  markChecked('claude-sonnet-5-5', 'sk-ant-1', true)
  markChecked('gpt-6.2-sol', 'sk-proj-1', true)
  expect(wasChecked('claude-sonnet-5-5', 'sk-ant-1')).toBe(true)
  expect(wasChecked('gpt-6.2-sol', 'sk-proj-1')).toBe(true)
  expect(wasChecked('claude-opus-5-5', 'sk-ant-1')).toBe(false)
  expect(wasChecked('claude-sonnet-5-5', 'sk-ant-2')).toBe(false)
  expect(wasChecked('claude-sonnet-5-5', '')).toBe(false)
  expect(JSON.stringify(sessionStorage)).not.toContain('sk-ant-1')
  markChecked('claude-haiku-5-5', 'sk-ant-1', true)
  expect(wasChecked('claude-sonnet-5-5', 'sk-ant-1')).toBe(true)
  markChecked('claude-sonnet-5-5', 'sk-ant-1', false)
  expect(wasChecked('claude-sonnet-5-5', 'sk-ant-1')).toBe(false)
  expect(wasChecked('claude-haiku-5-5', 'sk-ant-1')).toBe(true)
  expect(wasChecked('gpt-6.2-sol', 'sk-proj-1')).toBe(true)
})

test('blocked storage: nothing is remembered as checked', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError')
  })
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError')
  })
  expect(() => markChecked('claude-sonnet-5-5', 'sk-ant-1', true)).not.toThrow()
  expect(wasChecked('claude-sonnet-5-5', 'sk-ant-1')).toBe(false)
})
