import { PROFILE_SCHEMA, PROFILE_SYSTEM, type ProfileInput, profileAsk, profileFromText } from '../../agent/profile.ts'
import type { Profile } from '../../criteria.ts'
import { t } from '../../i18n.ts'
import { createClient, describeError, fallbackParams, spend } from './client.ts'

export async function extractProfile(apiKey: string, model: string, input: ProfileInput, previous: Profile | null) {
  const document =
    'pdf' in input
      ? {
          type: 'document' as const,
          source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: input.pdf },
        }
      : { type: 'document' as const, source: { type: 'text' as const, media_type: 'text/plain' as const, data: input.text } }

  try {
    const response = await createClient(apiKey).beta.messages.create({
      model,
      max_tokens: 8000,
      system: PROFILE_SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: PROFILE_SCHEMA } },
      messages: [{ role: 'user', content: [document, { type: 'text', text: profileAsk(input, previous) }] }],
      ...fallbackParams(model),
    })
    spend(model, response.usage)

    if (response.stop_reason === 'refusal') return { ok: false as const, message: t.profile.refused }
    // A document too long for the context window is cut off the same way as an answer too long for max_tokens.
    if (response.stop_reason === 'max_tokens' || response.stop_reason === 'model_context_window_exceeded')
      return { ok: false as const, message: t.profile.tooLong }

    const text = response.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
    return profileFromText(text, input, previous)
  } catch (error) {
    return { ok: false as const, message: describeError(error) }
  }
}
