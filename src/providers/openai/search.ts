import OpenAI from 'openai'
import { searchSystem, userMessage } from '../../agent/prompt.ts'
import {
  citedSources,
  finalSummary,
  limitHit,
  logUrl,
  newRun,
  openedUrls,
  type Page,
  PER_RUN,
  type Phase,
  recheck,
  SAVE_JOBS,
  type SearchEvent,
  saveJobs,
} from '../../agent/search.ts'
import type { Criteria } from '../../criteria.ts'
import { t } from '../../i18n.ts'
import { emptyUsage } from '../../lib/cost.ts'
import { allowedDomains, type Sources, searchTargets } from '../../sources.ts'
import { PROVIDERS } from '../registry.ts'
import { actionOf, addUsage, asInput, countTools, createClient, describeError, MAX_OUTPUT, refused, spend } from './client.ts'

type Item = OpenAI.Responses.ResponseOutputItem

// The app sees which pages the search tool opened, not their text: only an opened vacancy page vouches for it.
const SYSTEM = searchSystem([
  'Web search opens pages for you. Before you save a vacancy, open its own page whenever you can: a vacancy counts as checked only if its page was opened in this run.',
  // Seen in real runs: GPT-6 Luna opened listings with made-up keywords and page numbers
  // ("?keywords=Ctrlartd&page=133", "?page=35&trk=public_post_comment-text"), which cost pages and found nothing.
  'Open only the search URLs I gave, their next pages in order, vacancy pages, and links you saw on pages of this run. Never make up a listing URL: no keywords I did not give, no jumps to far pages, no tracking parameters.',
])

const MAX_TURNS = 20

export async function runSearch({
  apiKey,
  model,
  criteria,
  sources,
  known,
  djinniFrom,
  signal,
  onEvent,
}: {
  apiKey: string
  model: string
  criteria: Criteria
  sources: Sources
  known: string[]
  djinniFrom?: Record<string, number>
  signal: AbortSignal
  onEvent: (event: SearchEvent) => void
}) {
  const client = createClient(apiKey)
  const targets = searchTargets(sources)
  const domains = allowedDomains(sources)
  const tools: OpenAI.Responses.Tool[] = [
    { type: 'web_search', filters: { allowed_domains: domains } },
    { type: 'function', name: SAVE_JOBS.name, description: SAVE_JOBS.description, parameters: SAVE_JOBS.schema, strict: true },
  ]
  // Stable instructions go first as a developer message: the cached prefix of every turn.
  const input: OpenAI.Responses.ResponseInputItem[] = [
    { role: 'developer', content: SYSTEM },
    { role: 'user', content: userMessage(criteria, sources, new Date().toISOString().slice(0, 10), known, djinniFrom) },
  ]
  const run = newRun(targets, known, PROVIDERS.openai.readsPages)
  let usage = emptyUsage()
  let retries = 0

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const limit = limitHit(usage, run.saved.length, model)
      if (limit)
        return {
          ok: true as const,
          usage,
          opened: openedUrls(run),
          summary: t.agent.stoppedEarly(t.agent.limits[limit], run.saved.length),
          early: true,
        }
      // Nothing is stored on OpenAI's side: each turn resends the whole conversation, reasoning included.
      const stream = client.responses.stream(
        {
          model,
          input,
          tools,
          store: false,
          reasoning: { effort: 'medium' },
          max_output_tokens: MAX_OUTPUT,
          // Per request. It caps calls to built-in tools only, all of them together (OpenAI's API reference): here
          // web_search, which both searches and opens pages. save_jobs is a function tool, so it is not counted;
          // saveJobs holds its own limits. One number cannot hold searches or pages to what is left of their own
          // limit, so it is cut to what is left of both: the last request can pass one limit by at most what is
          // left of the other. The per-run limits themselves are enforced in limitHit, between requests, from the
          // calls counted in each response.
          max_tool_calls: Math.min(14, PER_RUN.search - usage.webSearches + PER_RUN.fetch - usage.webFetches),
        },
        { signal },
      )
      onEvent({ type: 'progress', phase: 'thinking', step: turn + 1 })
      stream.on('response.output_item.added', event => {
        const phase = phaseOf(event.item)
        if (phase) onEvent({ type: 'progress', phase, step: turn + 1 })
      })
      // The items a turn cut short had finished: its usage never arrives, but its searches are billed per call.
      const finished: Item[] = []
      stream.on('response.output_item.done', event => {
        finished.push(event.item)
        logItem(event.item, onEvent)
      })

      let response: OpenAI.Responses.ParsedResponse<unknown>
      try {
        response = await stream.finalResponse()
        // A stream cut off after response.created ends without its final event: the SDK still resolves, with the
        // response in_progress and no usage. That is a dropped stream, not a finished turn.
        if (response.status !== 'completed' && response.status !== 'incomplete' && response.status !== 'failed')
          throw new Error(`Stream ended with the response ${response.status}`)
        retries = 0
      } catch (error) {
        // A dropped connection mid-stream, strict tool arguments that do not parse (the SDK parses them), or a
        // server error event inside the stream (an APIError without a status): retry the turn. The SDK already
        // retried any error before the stream started, and a cancel must not be retried.
        // A turn that fails or is stopped here is billed in part, but reports no usage: only the searches it
        // finished are counted. Its tokens stay out of the run's cost and the spend counter.
        if (finished.length) {
          usage = addUsage(usage, null, countTools(finished))
          spend(model, { output: finished })
          onEvent({ type: 'usage', usage })
        }
        if ((error instanceof OpenAI.APIError && !midStream(error)) || retries++ >= 2) throw error
        onEvent({ type: 'log', text: t.agent.retrying, tone: 'warn' })
        turn--
        continue
      }

      const output = response.output
      usage = addUsage(usage, response.usage, countTools(output))
      spend(model, response)
      collectPages(output, run.pages)
      onEvent({ type: 'usage', usage })

      if (response.status === 'failed') return { ok: false as const, usage, message: describeFailure(response) }
      if (refused(output)) return { ok: false as const, usage, message: t.agent.refused }

      const calls = output.filter(item => item.type === 'function_call')
      const cut = response.status === 'incomplete'
      if (cut && response.incomplete_details?.reason === 'content_filter')
        return { ok: false as const, usage, message: t.agent.refused }
      if (calls.length === 0) {
        // Only the text after the last tool activity: earlier messages are the model's running notes.
        const lastTool = output.findLastIndex(item => item.type !== 'message' && item.type !== 'reasoning')
        const parts = output
          .slice(lastTool + 1)
          .flatMap(item => (item.type === 'message' ? item.content : []))
          .flatMap(c => (c.type === 'output_text' ? [c] : []))
        const summary = finalSummary(parts.map(c => c.text.trim()).join('\n\n'))
        // Out of tokens while still reasoning: nothing to show, so it is a cut-off, not a finished search.
        if (cut && !summary) return { ok: false as const, usage, message: t.agent.cutOff }
        const sources = citedSources(
          parts.flatMap(c => c.annotations.filter(a => a.type === 'url_citation')),
          domains,
        )
        return { ok: true as const, usage, opened: openedUrls(run), summary, sources }
      }
      if (cut) return { ok: false as const, usage, message: t.agent.cutOff }

      input.push(...asInput(output))
      for (const call of calls) {
        if (call.name !== SAVE_JOBS.name) {
          input.push({ type: 'function_call_output', call_id: call.call_id, output: 'Unknown tool' })
          continue
        }
        input.push({
          type: 'function_call_output',
          call_id: call.call_id,
          output: saveJobs(call.parsed_arguments, run, onEvent),
        })
      }
    }
    return {
      ok: true as const,
      usage,
      opened: openedUrls(run),
      summary: t.agent.stoppedEarly(t.agent.limits.turns, run.saved.length),
      early: true,
    }
  } catch (error) {
    if (error instanceof OpenAI.APIUserAbortError || signal.aborted)
      return { ok: true as const, usage, opened: openedUrls(run), summary: t.agent.stopped, stopped: true }
    return { ok: false as const, usage, message: describeError(error) }
  } finally {
    recheck(run, onEvent)
  }
}

const midStream = (error: InstanceType<typeof OpenAI.APIError>) =>
  error.status === undefined && !(error instanceof OpenAI.APIUserAbortError) && !(error instanceof OpenAI.APIConnectionError)

function phaseOf(item: { type: string }): Phase | null {
  if (item.type === 'reasoning') return 'thinking'
  if (item.type === 'web_search_call') return 'searching'
  if (item.type === 'function_call') return 'saving'
  if (item.type === 'message') return 'writing'
  return null
}

// A page the web search tool opened in this run was fetched live, so a job at exactly that URL counts as seen.
// The tool does not return the page text, so a listing that links to a job cannot vouch for it.
function collectPages(output: Item[], pages: Page[]) {
  for (const item of output) {
    const action = actionOf(item)
    if (item.type !== 'web_search_call' || item.status !== 'completed' || action?.type !== 'open_page' || !action.url) continue
    pages.push({ url: action.url, text: '', retrievedAt: Date.now() })
  }
}

function logItem(item: Item, onEvent: (e: SearchEvent) => void) {
  if (item.type !== 'web_search_call') return
  if (item.status === 'failed') {
    onEvent({ type: 'log', text: t.agent.searchFailed(item.status), tone: 'warn' })
    return
  }
  const action = item.action
  const query = action?.type === 'search' ? (action.query ?? action.queries?.join(' · ')) : undefined
  if (query) onEvent({ type: 'log', text: t.agent.searching(query) })
  if (action?.type === 'open_page' && action.url) onEvent({ type: 'log', text: t.agent.opening(logUrl(action.url)) })
}

function describeFailure(response: OpenAI.Responses.ParsedResponse<unknown>) {
  const detail = response.error?.message
  return t.errors.api(undefined, typeof detail === 'string' ? detail.slice(0, 200) : undefined)
}
