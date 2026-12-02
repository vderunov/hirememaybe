import Anthropic from '@anthropic-ai/sdk'
import { t } from '../../i18n.ts'
import { emptyUsage, type Usage } from '../../lib/cost.ts'
import { track } from '../../spend.ts'
import { PROVIDERS } from '../registry.ts'

const { label, host, console } = PROVIDERS.anthropic

// Haiku has only the older web tool versions and no server-side refusal fallback.
export const isHaiku = (model: string) => model === 'claude-haiku-5-5'

// The user brings their own key, so calling the API straight from the browser is intended here.
export const createClient = (apiKey: string) => new Anthropic({ apiKey, dangerouslyAllowBrowser: true })

// On a safety refusal, Sonnet/Opus 5.5 re-run the request on a fallback model server-side.
// Haiku 5.5 has no server-side fallback, so the params are omitted for it.
export const fallbackParams = (model: string) =>
  isHaiku(model) ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }

// Free check: fetching model info costs no tokens but proves the key works and has access to the model.
export async function checkKey(apiKey: string, model: string) {
  try {
    await createClient(apiKey).models.retrieve(model)
    return { ok: true as const }
  } catch (error) {
    return { ok: false as const, message: describeError(error) }
  }
}

export function describeError(error: unknown) {
  // A valid key from an organization that blocks browser requests (zero data retention and similar settings).
  if (error instanceof Anthropic.AuthenticationError && error.apiMessage?.startsWith('CORS requests are not allowed'))
    return t.errors.browserBlocked(console)
  if (error instanceof Anthropic.AuthenticationError) return t.errors.auth
  if (error instanceof Anthropic.PaymentRequiredError) return t.errors.payment(console)
  if (error instanceof Anthropic.PermissionDeniedError) return t.errors.permission(console)
  if (error instanceof Anthropic.NotFoundError) return t.errors.notFound
  if (error instanceof Anthropic.RateLimitError) return t.errors.rateLimit
  if (error instanceof Anthropic.APIConnectionError) return t.errors.connection(host)
  // 5xx, including 529 "Overloaded": a problem on Anthropic's side, so the raw API text helps no one.
  if (error instanceof Anthropic.InternalServerError) return t.errors.overloaded(label)
  if (error instanceof Anthropic.APIError && (error.type === 'overloaded_error' || error.type === 'api_error'))
    return t.errors.overloaded(label)
  if (error instanceof Anthropic.APIError) {
    const detail = (error.error as { error?: { message?: unknown } } | undefined)?.error?.message
    return t.errors.api(error.status, typeof detail === 'string' ? detail.slice(0, 200) : undefined)
  }
  return t.errors.unknown
}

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

// Adds one response's cost to the spend counter.
export const spend = (model: string, u: ApiUsage) => track(addUsage(emptyUsage(), u), model)
