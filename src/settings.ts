import { PROVIDER_IDS, PROVIDERS } from './providers/registry.ts'

// Every model of every provider, each tagged with its provider: the model choice also picks the provider.
export const MODELS = PROVIDER_IDS.flatMap(provider => PROVIDERS[provider].models.map(m => ({ ...m, provider })))

export type ModelId = (typeof MODELS)[number]['id']

// Unknown ids (old storage, tests) fall back to the default model.
export const modelInfo = (id: string) => MODELS.find(m => m.id === id) ?? MODELS[0]

const KEY = 'hmm:v1:apiKey'
const REMEMBER = 'hmm:v1:remember'
const MODEL = 'hmm:v1:model'

export function loadSettings() {
  const remember = localStorage.getItem(REMEMBER) === '1'
  const apiKey = (remember ? localStorage : sessionStorage).getItem(KEY) ?? ''
  const model = modelInfo(localStorage.getItem(MODEL) ?? '').id
  return { apiKey, remember, model }
}

export function saveKey(apiKey: string, remember: boolean) {
  localStorage.removeItem(KEY)
  sessionStorage.removeItem(KEY)
  localStorage.setItem(REMEMBER, remember ? '1' : '0')
  if (apiKey) (remember ? localStorage : sessionStorage).setItem(KEY, apiKey)
}

export function saveModel(model: ModelId) {
  localStorage.setItem(MODEL, model)
}
