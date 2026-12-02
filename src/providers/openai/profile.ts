import { PROFILE_SCHEMA, PROFILE_SYSTEM, type ProfileInput, profileAsk, profileFromText } from '../../agent/profile.ts'
import type { Profile } from '../../criteria.ts'
import { t } from '../../i18n.ts'
import { createClient, describeError, filtered, MAX_OUTPUT, refused, spend } from './client.ts'

export async function extractProfile(apiKey: string, model: string, input: ProfileInput, previous: Profile | null) {
  const document =
    'pdf' in input
      ? {
          type: 'input_file' as const,
          filename: `${input.source}.pdf`,
          file_data: `data:application/pdf;base64,${input.pdf}`,
        }
      : { type: 'input_text' as const, text: `<document>\n${input.text}\n</document>` }

  try {
    const response = await createClient(apiKey).responses.create({
      model,
      store: false,
      reasoning: { effort: 'low' },
      max_output_tokens: MAX_OUTPUT,
      text: { format: { type: 'json_schema', name: 'profile', schema: PROFILE_SCHEMA, strict: true } },
      input: [
        { role: 'developer', content: PROFILE_SYSTEM },
        { role: 'user', content: [document, { type: 'input_text', text: profileAsk(input, previous) }] },
      ],
    })
    spend(model, response)

    if (refused(response.output) || filtered(response)) return { ok: false as const, message: t.profile.refused }
    if (response.status === 'incomplete') return { ok: false as const, message: t.profile.tooLong }
    return profileFromText(response.output_text, input, previous)
  } catch (error) {
    return { ok: false as const, message: describeError(error) }
  }
}
