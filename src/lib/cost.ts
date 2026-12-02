import { modelInfo } from '../settings.ts'

export type Usage = {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
  webSearches: number
  webFetches: number
}

export const emptyUsage = () => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, webSearches: 0, webFetches: 0 })

type ApiUsage = {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
  server_tool_use?: { web_search_requests?: number; web_fetch_requests?: number } | null
}

export const addUsage = (sum: Usage, u: ApiUsage) => ({
  input: sum.input + u.input_tokens,
  output: sum.output + u.output_tokens,
  cacheWrite: sum.cacheWrite + (u.cache_creation_input_tokens ?? 0),
  cacheRead: sum.cacheRead + (u.cache_read_input_tokens ?? 0),
  webSearches: sum.webSearches + (u.server_tool_use?.web_search_requests ?? 0),
  webFetches: sum.webFetches + (u.server_tool_use?.web_fetch_requests ?? 0),
})

// List-price estimate in USD: cache writes 1.25x input, cache reads 0.1x input, web search $10 per 1000.
// A refusal fallback can bill part of a run at another model's price, so this is an estimate.
export function estimateCost(usage: Usage, modelId: string) {
  const m = modelInfo(modelId)
  const perToken = (price: number) => price / 1_000_000
  return (
    usage.input * perToken(m.input) +
    usage.cacheWrite * perToken(m.input) * 1.25 +
    usage.cacheRead * perToken(m.input) * 0.1 +
    usage.output * perToken(m.output) +
    usage.webSearches * 0.01
  )
}

export const totalTokens = (u: Usage) => u.input + u.output + u.cacheWrite + u.cacheRead

// "≈ $0.05", but "< $0.01" alone: "≈ < $0.01" reads as a typo.
export const approx = (usd: string) => (usd.startsWith('<') ? usd : `≈ ${usd}`)

export const formatUsd = (usd: number) => (usd < 0.01 ? '< $0.01' : `$${usd.toFixed(2)}`)
