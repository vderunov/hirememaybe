import Anthropic from '@anthropic-ai/sdk'
import { fitFromReport, fitRequest, fitSystem, isJobPage, REPORT_FIT, RETRY_NOTE, wait } from '../../agent/fit.ts'
import type { Job } from '../../agent/search.ts'
import type { Profile } from '../../criteria.ts'
import { t } from '../../i18n.ts'
import { emptyUsage, estimateCost } from '../../lib/cost.ts'
import { addUsage, createClient, describeError, fallbackParams, spend } from './client.ts'

const reportTool = {
  name: REPORT_FIT.name,
  description: REPORT_FIT.description,
  strict: true,
  input_schema: REPORT_FIT.schema,
}

// Each turn is a new request; a few cover a pause_turn or two and one retry before the report.
const MAX_TURNS = 4
const SYSTEM = fitSystem('with web_fetch')

export async function checkFit({
  apiKey,
  model,
  job,
  profile,
  signal,
  retryDelay = 4000,
}: {
  apiKey: string
  model: string
  job: Pick<Job, 'url' | 'host' | 'title' | 'company'>
  profile: Profile
  signal: AbortSignal
  retryDelay?: number // ms; tests pass 0
}) {
  const client = createClient(apiKey)
  // The same fetch tool on every model. The newer version filters pages in code execution, and there
  // Sonnet and Opus wrap the URL in an extra object, so every fetch fails as invalid_tool_input.
  const tools = [
    {
      type: 'web_fetch_20250910' as const,
      name: 'web_fetch' as const,
      max_uses: 2,
      allowed_domains: [job.host],
      max_content_tokens: 12_000,
    },
    reportTool,
  ]
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: fitRequest(job, profile) }]
  let usage = emptyUsage()
  let fetched = false
  // A malformed fetch call says nothing about the vacancy, so it must not read as "may be closed".
  let badCall = false
  let retried = false
  const fail = (message: string) => ({ ok: false as const, message })

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const message = await client.beta.messages.create(
        {
          model,
          max_tokens: 16_000,
          system: SYSTEM,
          tools,
          messages,
          output_config: { effort: 'low' },
          ...fallbackParams(model),
        },
        { signal },
      )
      usage = addUsage(usage, message.usage)
      spend(model, message.usage)
      fetched ||= message.content.some(
        b => b.type === 'web_fetch_tool_result' && b.content.type === 'web_fetch_result' && isJobPage(b.content.url, job),
      )
      badCall ||= message.content.some(
        b => b.type === 'web_fetch_tool_result' && 'error_code' in b.content && b.content.error_code === 'invalid_tool_input',
      )

      if (message.stop_reason === 'refusal') return fail(t.fit.refused)
      // Out of tokens: a report in this message may be cut off mid-input, so it is not used.
      if (message.stop_reason === 'max_tokens' || message.stop_reason === 'model_context_window_exceeded')
        return fail(t.fit.noAnswer)
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: message.content })
        continue
      }
      const call = message.content.find(
        (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use' && b.name === REPORT_FIT.name,
      )
      // The page never loaded: ask for it once more in the same conversation, after a pause.
      // A page that loaded but is not this vacancy is not retried: a second fetch would show the same.
      if (!fetched && !retried) {
        retried = true
        messages.push({ role: 'assistant', content: message.content })
        messages.push({
          role: 'user',
          content: call ? [{ type: 'tool_result', tool_use_id: call.id, is_error: true, content: RETRY_NOTE }] : RETRY_NOTE,
        })
        await wait(retryDelay, signal)
        continue
      }
      if (!fetched && badCall) return fail(t.fit.toolFailed)
      if (!call) return fail(t.fit.noAnswer)
      return fitFromReport(call.input, { fetched, profile, cost: estimateCost(usage, model) })
    }
    return fail(t.fit.noAnswer)
  } catch (error) {
    if (error instanceof Anthropic.APIUserAbortError || signal.aborted) return fail(t.fit.stopped)
    return fail(describeError(error))
  }
}
