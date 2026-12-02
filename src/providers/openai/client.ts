import OpenAI from 'openai'
import { t } from '../../i18n.ts'
import { emptyUsage, type Usage } from '../../lib/cost.ts'
import { track } from '../../spend.ts'
import { PROVIDERS } from '../registry.ts'

const { label, host, console } = PROVIDERS.openai

// Reasoning tokens count against max_output_tokens; OpenAI's reasoning guide recommends reserving at least
// 25k for reasoning and output. Spend is bounded by maxCost and effort, not by this cap.
export const MAX_OUTPUT = 25_000

// The user brings their own key, so calling the API straight from the browser is intended here.
export const createClient = (apiKey: string) => new OpenAI({ apiKey, dangerouslyAllowBrowser: true })

// Free check: fetching model info costs no tokens but proves the key works and has access to the model.
export async function checkKey(apiKey: string, model: string) {
  try {
    await createClient(apiKey).models.retrieve(model)
    return { ok: true as const }
  } catch (error) {
    return { ok: false as const, message: describeError(error) }
  }
}

const SPEND_LIMITS = ['organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'organization_usage_limit_exceeded']

export function describeError(error: unknown) {
  if (error instanceof OpenAI.AuthenticationError) return t.errors.auth
  // Billing problems come as 429 too; retrying them does not help, so they get their own messages.
  if (error instanceof OpenAI.RateLimitError) {
    if (SPEND_LIMITS.includes(error.code ?? '')) return t.errors.limit(console)
    if (error.code === 'credit_balance_exhausted' || error.code === 'insufficient_quota' || error.type === 'insufficient_quota')
      return t.errors.payment(console)
    return t.errors.rateLimit
  }
  if (error instanceof OpenAI.PermissionDeniedError) return t.errors.permission(console)
  if (error instanceof OpenAI.NotFoundError) return t.errors.notFound
  if (error instanceof OpenAI.APIConnectionError) return t.errors.connection(host)
  if (error instanceof OpenAI.InternalServerError) return t.errors.overloaded(label)
  if (error instanceof OpenAI.APIError) {
    const detail = (error.error as { message?: unknown } | undefined)?.message
    return t.errors.api(error.status, typeof detail === 'string' ? detail.slice(0, 200) : undefined)
  }
  return t.errors.unknown
}

// Output items to send back as input on the next turn. The SDK's parsing adds `parsed_arguments` to function
// calls and `parsed` to text parts; the API rejects both as unknown input parameters.
export const asInput = (output: OpenAI.Responses.ResponseOutputItem[]) =>
  output.map(item => {
    if (item.type === 'function_call') {
      const { parsed_arguments: _, ...call } = item as typeof item & { parsed_arguments?: unknown }
      return call
    }
    if (item.type === 'message')
      return {
        ...item,
        content: item.content.map(({ parsed: _, ...part }: (typeof item.content)[number] & { parsed?: unknown }) => part),
      }
    return item
  }) as OpenAI.Responses.ResponseInputItem[]

// A safety refusal comes back as a refusal part inside a message, not as a stop reason.
export const refused = (output: OpenAI.Responses.ResponseOutputItem[]) =>
  output.some(item => item.type === 'message' && item.content.some(c => c.type === 'refusal'))

// Stopped by OpenAI's content filter: treated like a refusal, not like running out of tokens.
export const filtered = (response: { status?: string; incomplete_details?: { reason?: string } | null }) =>
  response.status === 'incomplete' && response.incomplete_details?.reason === 'content_filter'

type ApiUsage = {
  input_tokens: number
  output_tokens: number
  input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } | null
}

// input_tokens includes the cached and the cache-written tokens; Usage keeps the three apart.
// Web searches and opened pages are not in the usage report: the search loop counts them from the output.
export function addUsage(sum: Usage, u: ApiUsage | null | undefined, tools = { searches: 0, fetches: 0 }) {
  const cached = u?.input_tokens_details?.cached_tokens ?? 0
  const written = u?.input_tokens_details?.cache_write_tokens ?? 0
  return {
    input: sum.input + (u ? u.input_tokens - cached - written : 0),
    output: sum.output + (u?.output_tokens ?? 0),
    cacheWrite: sum.cacheWrite + written,
    cacheRead: sum.cacheRead + cached,
    webSearches: sum.webSearches + tools.searches,
    webFetches: sum.webFetches + tools.fetches,
  }
}

type Item = OpenAI.Responses.ResponseOutputItem

export const actionOf = (item: Item) => (item.type === 'web_search_call' ? item.action : undefined)

// Billed searches and opened pages, for the per-run limits and the cost estimate.
export function countTools(output: Item[]) {
  const actions = output.map(actionOf)
  return {
    searches: actions.filter(a => a?.type === 'search').length,
    fetches: actions.filter(a => a?.type === 'open_page').length,
  }
}

// Adds one response's cost to the spend counter.
export const spend = (model: string, response: { usage?: ApiUsage | null; output: Item[] }) =>
  track(addUsage(emptyUsage(), response.usage, countTools(response.output)), model)
