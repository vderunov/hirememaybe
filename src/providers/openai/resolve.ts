import { REPORT_CAREERS, RESOLVE_SYSTEM, resolveRequest, toResolutions } from '../../agent/resolve.ts'
import { t } from '../../i18n.ts'
import { createClient, describeError, refused } from './client.ts'

const reportTool = {
  type: 'function' as const,
  name: REPORT_CAREERS.name,
  description: REPORT_CAREERS.description,
  parameters: REPORT_CAREERS.schema,
  strict: true,
}

export async function resolveCompanies(apiKey: string, model: string, names: string[]) {
  try {
    // One request: the model searches, then reports. max_tool_calls counts the searches only.
    // parse() also parses the strict report arguments.
    const response = await createClient(apiKey).responses.parse({
      model,
      store: false,
      reasoning: { effort: 'low' },
      max_output_tokens: 8000,
      max_tool_calls: Math.min(10, names.length * 2),
      tools: [{ type: 'web_search' }, reportTool],
      input: [
        { role: 'developer', content: RESOLVE_SYSTEM },
        { role: 'user', content: resolveRequest(names) },
      ],
    })

    const call = response.output.find(item => item.type === 'function_call' && item.name === REPORT_CAREERS.name)
    if (call?.type === 'function_call') return { ok: true as const, resolved: toResolutions(names, call.parsed_arguments) }
    if (refused(response.output)) return { ok: false as const, message: t.agent.resolveRefused }
    return { ok: false as const, message: t.agent.resolveEmpty }
  } catch (error) {
    return { ok: false as const, message: describeError(error) }
  }
}
