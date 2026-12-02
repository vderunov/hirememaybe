import type Anthropic from '@anthropic-ai/sdk'
import { REPORT_CAREERS, RESOLVE_SYSTEM, resolveRequest, toResolutions } from '../../agent/resolve.ts'
import { t } from '../../i18n.ts'
import { createClient, describeError, fallbackParams, isHaiku, spend } from './client.ts'

const reportTool = {
  name: REPORT_CAREERS.name,
  description: REPORT_CAREERS.description,
  strict: true,
  input_schema: REPORT_CAREERS.schema,
}

export async function resolveCompanies(apiKey: string, model: string, names: string[]) {
  const client = createClient(apiKey)
  const webSearch = {
    type: isHaiku(model) ? ('web_search_20250305' as const) : ('web_search_20260209' as const),
    name: 'web_search' as const,
    max_uses: Math.min(10, names.length * 2),
  }
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: resolveRequest(names) }]

  try {
    // Server-side web search may pause a long turn; resend to let it resume, a few times at most.
    for (let turn = 0; turn < 4; turn++) {
      const response = await client.beta.messages.create({
        model,
        max_tokens: 8000,
        system: RESOLVE_SYSTEM,
        tools: [webSearch, reportTool],
        output_config: { effort: 'low' },
        messages,
        ...fallbackParams(model),
      })
      spend(model, response.usage)

      // Stop reason first: a refusal or max_tokens can cut a tool call off mid-input.
      if (response.stop_reason === 'refusal') return { ok: false as const, message: t.agent.resolveRefused }
      if (response.stop_reason === 'max_tokens' || response.stop_reason === 'model_context_window_exceeded') break
      const call = response.content.find(b => b.type === 'tool_use' && b.name === REPORT_CAREERS.name)
      if (call?.type === 'tool_use') return { ok: true as const, resolved: toResolutions(names, call.input) }
      if (response.stop_reason !== 'pause_turn') break
      messages.push({ role: 'assistant', content: response.content })
    }
    return { ok: false as const, message: t.agent.resolveEmpty }
  } catch (error) {
    return { ok: false as const, message: describeError(error) }
  }
}
