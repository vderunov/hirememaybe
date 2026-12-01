import { expect, test } from 'vitest'
import { loadSettings, MODELS, saveKey, saveModel } from './settings.ts'

test('defaults: no key, not remembered, Sonnet 5.5', () => {
  expect(loadSettings()).toEqual({ apiKey: '', remember: false, model: 'claude-sonnet-5-5' })
  expect(MODELS[0].id).toBe('claude-sonnet-5-5')
})

test('key goes to sessionStorage unless remembered', () => {
  saveKey('sk-ant-1', false)
  expect(sessionStorage.getItem('hmm:v1:apiKey')).toBe('sk-ant-1')
  expect(localStorage.getItem('hmm:v1:apiKey')).toBeNull()
  expect(loadSettings()).toMatchObject({ apiKey: 'sk-ant-1', remember: false })
})

test('remembered key moves to localStorage and back', () => {
  saveKey('sk-ant-1', true)
  expect(localStorage.getItem('hmm:v1:apiKey')).toBe('sk-ant-1')
  expect(sessionStorage.getItem('hmm:v1:apiKey')).toBeNull()
  expect(loadSettings()).toMatchObject({ apiKey: 'sk-ant-1', remember: true })

  saveKey('sk-ant-1', false)
  expect(localStorage.getItem('hmm:v1:apiKey')).toBeNull()
  expect(sessionStorage.getItem('hmm:v1:apiKey')).toBe('sk-ant-1')
})

test('an empty key clears both storages', () => {
  saveKey('sk-ant-1', true)
  saveKey('', true)
  expect(localStorage.getItem('hmm:v1:apiKey')).toBeNull()
  expect(sessionStorage.getItem('hmm:v1:apiKey')).toBeNull()
  expect(loadSettings().apiKey).toBe('')
})

test('model choice is saved; unknown stored model falls back to the default', () => {
  saveModel('claude-haiku-5-5')
  expect(loadSettings().model).toBe('claude-haiku-5-5')
  localStorage.setItem('hmm:v1:model', 'gpt-whatever')
  expect(loadSettings().model).toBe('claude-sonnet-5-5')
})
