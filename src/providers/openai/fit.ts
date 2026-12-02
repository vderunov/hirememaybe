import OpenAI from 'openai'
import { fitFromReport, fitRequest, fitSystem, isJobPage, REPORT_FIT, RETRY_NOTE, wait } from '../../agent/fit.ts'
import type { Job } from '../../agent/search.ts'
import type { Profile } from '../../criteria.ts'
import { t } from '../../i18n.ts'
import { emptyUsage, estimateCost } from '../../lib/cost.ts'
import { addUsage, asInput, createClient, describeError, filtered, MAX_OUTPUT, refused, spend } from './client.ts'

const reportTool = {
  type: 'function' as const,
  name: REPORT_FIT.name,
  description: REPORT_FIT.description,
  parameters: REPORT_FIT.schema,
  strict: true,
}

const SYSTEM = fitSystem('with web search (open the page itself)')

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
  const tools = [{ type: 'web_search' as const, filters: { allowed_domains: [job.host] } }, reportTool]
  const input: OpenAI.Responses.ResponseInputItem[] = [
    { role: 'developer', content: SYSTEM },
    { role: 'user', content: fitRequest(job, profile) },
  ]
  let usage = emptyUsage()
  let fetched = false
  const fail = (message: string) => ({ ok: false as const, message })

  try {
    // At most two requests: the first, and one retry if the page never loaded.
    for (let attempt = 0; ; attempt++) {
      // parse() also parses the strict report arguments.
      const response = await client.responses.parse(
        { model, input, tools, store: false, reasoning: { effort: 'low' }, max_output_tokens: MAX_OUTPUT, max_tool_calls: 3 },
        { signal },
      )
      const actions = response.output.map(item => (item.type === 'web_search_call' ? item.action : undefined))
      const opened = response.output.flatMap(item =>
        item.type === 'web_search_call' && item.status === 'completed' && item.action?.type === 'open_page'
          ? [item.action.url]
          : [],
      )
      usage = addUsage(usage, response.usage, {
        searches: actions.filter(a => a?.type === 'search').length,
        fetches: opened.length,
      })
      spend(model, response)
      // The tool returns no page text: the vacancy page itself, opened in this run, is the proof it was read.
      fetched ||= opened.some(url => isJobPage(url, job))

      if (refused(response.output) || filtered(response)) return fail(t.fit.refused)
      // Out of tokens: a report in this response may be cut off, so it is not used.
      if (response.status === 'incomplete') return fail(t.fit.noAnswer)
      const call = response.output.find(item => item.type === 'function_call' && item.name === REPORT_FIT.name)
      // The page never loaded: ask for it once more in the same conversation, after a pause.
      if (!fetched && attempt === 0) {
        input.push(...asInput(response.output))
        input.push(
          call?.type === 'function_call'
            ? { type: 'function_call_output', call_id: call.call_id, output: RETRY_NOTE }
            : { role: 'user', content: RETRY_NOTE },
        )
        await wait(retryDelay, signal)
        continue
      }
      if (call?.type !== 'function_call') return fail(t.fit.noAnswer)
      return fitFromReport(call.parsed_arguments, { fetched, profile, cost: estimateCost(usage, model) })
    }
  } catch (error) {
    if (error instanceof OpenAI.APIUserAbortError || signal.aborted) return fail(t.fit.stopped)
    return fail(describeError(error))
  }
}
