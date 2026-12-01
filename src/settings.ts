import { t } from './i18n.ts'

// Price per 1M tokens, USD. `perSearch` is a rough range for one search run, shown before starting;
// `maxCost` is the hard stop for one run, about twice its upper end. `perFit`: one vacancy comparison.
export const MODELS = [
  {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    short: 'Sonnet 5.5',
    note: t.models.recommended,
    input: 2,
    output: 10,
    perSearch: '$0.05–0.40',
    perFit: '$0.02–0.08',
    maxCost: 1.6,
  },
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    short: 'Opus 5.5',
    note: t.models.precise,
    input: 4,
    output: 20,
    perSearch: '$0.10–0.80',
    perFit: '$0.04–0.15',
    maxCost: 3.2,
  },
  {
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    short: 'Haiku 5.5',
    note: t.models.cheapest,
    input: 0.1,
    output: 0.5,
    perSearch: '$0.01–0.05',
    perFit: '< $0.01',
    maxCost: 0.2,
  },
] as const

export type ModelId = (typeof MODELS)[number]['id']

// Unknown ids (old storage, tests) fall back to the default model.
export const modelInfo = (id: string) => MODELS.find(m => m.id === id) ?? MODELS[0]

// Haiku has only the older web tool versions and no server-side refusal fallback.
export const isHaiku = (model: string) => model === 'claude-haiku-5-5'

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
