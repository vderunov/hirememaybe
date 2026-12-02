import { PROVIDERS } from '../providers/registry.ts'
import { modelInfo } from '../settings.ts'

// Provider-neutral: each provider maps its API's usage report into this shape.
export type Usage = {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
  webSearches: number
  webFetches: number
}

export const emptyUsage = () => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, webSearches: 0, webFetches: 0 })

// List-price estimate in USD: cache writes 1.25x input, cache reads and web search at the model's and provider's prices.
// A refusal fallback can bill part of a run at another model's price, so this is an estimate.
export function estimateCost(usage: Usage, modelId: string) {
  const m = modelInfo(modelId)
  const perToken = (price: number) => price / 1_000_000
  return (
    usage.input * perToken(m.input) +
    usage.cacheWrite * perToken(m.input) * 1.25 +
    usage.cacheRead * perToken(m.cachedInput) +
    usage.output * perToken(m.output) +
    usage.webSearches * PROVIDERS[m.provider].searchPrice
  )
}

export const totalTokens = (u: Usage) => u.input + u.output + u.cacheWrite + u.cacheRead

// "≈ $0.05", but "< $0.01" alone: "≈ < $0.01" reads as a typo.
export const approx = (usd: string) => (usd.startsWith('<') ? usd : `≈ ${usd}`)

export const formatUsd = (usd: number) => (usd < 0.01 ? '< $0.01' : `$${usd.toFixed(2)}`)
