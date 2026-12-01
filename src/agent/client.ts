import Anthropic from '@anthropic-ai/sdk'
import { t } from '../i18n.ts'
import { isHaiku } from '../settings.ts'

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
  if (error instanceof Anthropic.AuthenticationError) return t.errors.auth
  if (error instanceof Anthropic.PaymentRequiredError) return t.errors.payment
  if (error instanceof Anthropic.PermissionDeniedError) return t.errors.permission
  if (error instanceof Anthropic.NotFoundError) return t.errors.notFound
  if (error instanceof Anthropic.RateLimitError) return t.errors.rateLimit
  if (error instanceof Anthropic.APIConnectionError) return t.errors.connection
  // 5xx, including 529 "Overloaded": a problem on Anthropic's side, so the raw API text helps no one.
  if (error instanceof Anthropic.InternalServerError) return t.errors.overloaded
  if (error instanceof Anthropic.APIError) {
    const detail = (error.error as { error?: { message?: unknown } } | undefined)?.error?.message
    return t.errors.api(error.status, typeof detail === 'string' ? detail.slice(0, 200) : undefined)
  }
  return t.errors.unknown
}
