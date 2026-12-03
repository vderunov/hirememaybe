import { PROVIDER_IDS, PROVIDERS, type ProviderId } from './providers/registry.ts'

// Every model of every provider, each tagged with its provider: the model choice also picks the provider.
export const MODELS = PROVIDER_IDS.flatMap(provider => PROVIDERS[provider].models.map(m => ({ ...m, provider })))

export type ModelId = (typeof MODELS)[number]['id']

// Unknown ids (old storage, tests) fall back to the default model.
export const modelInfo = (id: string) => MODELS.find(m => m.id === id) ?? MODELS[0]

export const providerOf = (model: string) => modelInfo(model).provider

// The provider whose key prefix matches longest ("sk-ant-" beats "sk-"), or null.
export function providerOfKey(apiKey: string) {
  const matches = PROVIDER_IDS.filter(id => apiKey.startsWith(PROVIDERS[id].keyPrefix))
  return matches.sort((a, b) => PROVIDERS[b].keyPrefix.length - PROVIDERS[a].keyPrefix.length)[0] ?? null
}

// A key that belongs to another provider is never sent: that would hand one vendor's secret to the other.
// A key with an unknown prefix may still be tried; the provider's answer says whether it works.
export function keyFor(apiKey: string, provider: ProviderId) {
  const owner = providerOfKey(apiKey)
  return owner === null || owner === provider ? apiKey : ''
}

// One key per provider, so switching providers keeps both. Before OpenAI there was one key, always Claude's.
const keyName = (provider: ProviderId) => `hmm:v1:key:${provider}`
const LEGACY_KEY = 'hmm:v1:apiKey'
const REMEMBER = 'hmm:v1:remember'
const MODEL = 'hmm:v1:model'

// Blocked cookies make every storage call throw SecurityError: then nothing is remembered and the app still runs.
function read(name: string) {
  try {
    return localStorage.getItem(name) ?? sessionStorage.getItem(name)
  } catch {
    return null
  }
}

export const loadKey = (provider: ProviderId) => read(keyName(provider)) ?? ''

export function loadSettings() {
  try {
    const legacy = read(LEGACY_KEY)
    if (legacy !== null) {
      const storage = localStorage.getItem(LEGACY_KEY) !== null ? localStorage : sessionStorage
      storage.setItem(keyName('anthropic'), legacy)
      storage.removeItem(LEGACY_KEY)
    }
    const remember = localStorage.getItem(REMEMBER) === '1'
    const model = modelInfo(localStorage.getItem(MODEL) ?? '').id
    return { apiKey: loadKey(providerOf(model)), remember, model }
  } catch {
    return { apiKey: '', remember: false, model: MODELS[0].id }
  }
}

// Saves one provider's key; "remember" moves every provider's key to the matching storage.
export function saveKey(provider: ProviderId, apiKey: string, remember: boolean) {
  try {
    localStorage.setItem(REMEMBER, remember ? '1' : '0')
    const storage = remember ? localStorage : sessionStorage
    for (const id of PROVIDER_IDS) {
      const value = id === provider ? apiKey : loadKey(id)
      localStorage.removeItem(keyName(id))
      sessionStorage.removeItem(keyName(id))
      if (value) storage.setItem(keyName(id), value)
    }
  } catch {
    // Blocked or full storage: the key lives only in the page's state until reload.
  }
}

export function saveModel(model: ModelId) {
  try {
    localStorage.setItem(MODEL, model)
    localStorage.setItem(`${MODEL}:${providerOf(model)}`, model)
  } catch {
    // Blocked storage: the choice lasts until reload.
  }
}

// The model last chosen with this provider, or its first one.
export function lastModel(provider: ProviderId) {
  const saved = modelInfo(read(`${MODEL}:${provider}`) ?? '')
  return saved.provider === provider ? saved.id : PROVIDERS[provider].models[0].id
}

// A key that passed a check stays checked after a reload (switching the language reloads the page). This tab's
// sessionStorage keeps only a hash of the model and the key, one per model, never the key itself: a run on Haiku
// does not make the check of Sonnet forgotten.
const CHECKED = 'hmm:v1:checked'

function fingerprint(model: string, apiKey: string) {
  let hash = 0x811c9dc5
  for (const char of `${model}\n${apiKey}`) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193)
  return (hash >>> 0).toString(16)
}

export function markChecked(model: string, apiKey: string, ok: boolean) {
  try {
    const name = `${CHECKED}:${model}`
    if (ok && apiKey) sessionStorage.setItem(name, fingerprint(model, apiKey))
    else sessionStorage.removeItem(name)
  } catch {
    // Blocked storage: the key shows as not checked after a reload.
  }
}

export function wasChecked(model: string, apiKey: string) {
  try {
    return !!apiKey && sessionStorage.getItem(`${CHECKED}:${model}`) === fingerprint(model, apiKey)
  } catch {
    return false
  }
}
