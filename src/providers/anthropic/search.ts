import Anthropic from '@anthropic-ai/sdk'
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
import { addUsage, createClient, describeError, fallbackParams, spend } from './client.ts'

const saveJobsTool = {
  name: SAVE_JOBS.name,
  description: SAVE_JOBS.description,
  strict: true,
  eager_input_streaming: true,
  input_schema: SAVE_JOBS.schema,
}

const SYSTEM = searchSystem()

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
  const domains = allowedDomains(sources)
  const targets = searchTargets(sources)
  const fallback = fallbackParams(model)
  // The basic tools on every model. With the _20260209 ones Claude reads pages from code execution, and a link it
  // saw only there cannot be opened in a later request (url_not_in_prior_context): a source cut by the page limit
  // could not be finished, and the retries spent the run's pages. Sonnet also wrapped some calls in "params".
  // max_uses counts over the whole run, which is one turn: every request after the first sends back only tool results.
  const tools = [
    {
      type: 'web_search_20250305' as const,
      name: 'web_search' as const,
      max_uses: PER_RUN.search,
      allowed_domains: domains,
    },
    {
      type: 'web_fetch_20250910' as const,
      name: 'web_fetch' as const,
      max_uses: PER_RUN.fetch,
      allowed_domains: domains,
      max_content_tokens: 20_000,
    },
    saveJobsTool,
  ]

  const messages: Anthropic.Beta.BetaMessageParam[] = [
    { role: 'user', content: userMessage(criteria, sources, new Date().toISOString().slice(0, 10), known, djinniFrom) },
  ]
  const run = newRun(targets, known, PROVIDERS.anthropic.readsPages)
  let usage = emptyUsage()
  let retries = 0
  const bill = (u: Anthropic.Beta.BetaUsage) => {
    usage = addUsage(usage, u)
    spend(model, u)
    onEvent({ type: 'usage', usage })
  }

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
      const stream = client.beta.messages.stream(
        {
          model,
          // Thinking counts toward max_tokens; 64k is the documented start for long agentic streamed turns.
          max_tokens: 64_000,
          system: SYSTEM,
          tools,
          messages,
          // Each turn resends the fetched pages; caching makes those re-reads cost a tenth.
          cache_control: { type: 'ephemeral' },
          output_config: { effort: 'medium', task_budget: { type: 'tokens', total: 200_000 } },
          ...fallback,
          betas: ['task-budgets-2026-03-13', ...(fallback.betas ?? [])],
        },
        { signal },
      )
      onEvent({ type: 'progress', phase: 'thinking', step: turn + 1 })
      // A block's start arrives as soon as the model begins it; its result can come much later
      // (bot-protected pages time out), so this keeps the user informed during long silences.
      // What a turn cut short had reported so far: its input from message_start. Output arrives only at the end.
      let partial: Anthropic.Beta.BetaUsage | undefined
      stream.on('streamEvent', (event, snapshot) => {
        partial = snapshot.usage
        const phase = event.type === 'content_block_start' ? phaseOf(event.content_block) : null
        if (phase) onEvent({ type: 'progress', phase, step: turn + 1 })
      })
      stream.on('contentBlock', block => logBlock(block, onEvent))

      let message: Anthropic.Beta.BetaMessage
      try {
        message = await stream.finalMessage()
        retries = 0
      } catch (error) {
        // With eager input streaming an unparseable tool input or a dropped connection rejects here, and an
        // overloaded or api error event inside the stream arrives as an APIError the SDK does not retry: retry the turn.
        // A turn that fails or is stopped here is billed in part: count the input it reported when it started.
        // Still missing from the estimate: its output, and the pages its tools read, which arrive only at the end.
        if (partial) bill(partial)
        if ((error instanceof Anthropic.APIError && !midStream(error)) || retries++ >= 2) throw error
        onEvent({ type: 'log', text: t.agent.retrying, tone: 'warn' })
        turn--
        continue
      }

      bill(message.usage)
      collectPages(message.content, run.pages)

      if (message.stop_reason === 'refusal') return { ok: false as const, usage, message: t.agent.refused }
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: message.content })
        continue
      }

      const calls = message.content.filter(b => b.type === 'tool_use')
      const cut = message.stop_reason === 'max_tokens' || message.stop_reason === 'model_context_window_exceeded'
      if (calls.length === 0) {
        // Only the text after the last tool activity: earlier text blocks are the model's running notes
        // between tool calls ("Now SoftServe via search."), not the summary.
        const lastTool = message.content.findLastIndex(b => b.type !== 'text')
        const blocks = message.content.slice(lastTool + 1).filter(b => b.type === 'text')
        const summary = finalSummary(blocks.map(b => b.text.trim()).join('\n\n'))
        // Out of tokens while still thinking: nothing to show, so it is a cut-off, not a finished search.
        if (cut && !summary) return { ok: false as const, usage, message: t.agent.cutOff }
        const sources = citedSources(
          blocks.flatMap(b => (b.citations ?? []) as { url?: unknown; title?: unknown }[]),
          domains,
        )
        return { ok: true as const, usage, opened: openedUrls(run), summary, sources }
      }
      if (cut) return { ok: false as const, usage, message: t.agent.cutOff }

      messages.push({ role: 'assistant', content: message.content })
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = calls.map(call => {
        if (call.name !== SAVE_JOBS.name)
          return { type: 'tool_result', tool_use_id: call.id, is_error: true, content: 'Unknown tool' }
        return { type: 'tool_result', tool_use_id: call.id, content: saveJobs(call.input, run, onEvent) }
      })
      messages.push({ role: 'user', content: results })
    }
    return {
      ok: true as const,
      usage,
      opened: openedUrls(run),
      summary: t.agent.stoppedEarly(t.agent.limits.turns, run.saved.length),
      early: true,
    }
  } catch (error) {
    if (error instanceof Anthropic.APIUserAbortError || signal.aborted)
      return { ok: true as const, usage, opened: openedUrls(run), summary: t.agent.stopped, stopped: true }
    return { ok: false as const, usage, message: describeError(error) }
  } finally {
    recheck(run, onEvent)
  }
}

// An error event inside a stream: its status is the stream's 200 or missing (Anthropic's "Handle an error in a stream").
const midStream = (error: InstanceType<typeof Anthropic.APIError>) =>
  (error.status === undefined || error.status === 200) && (error.type === 'overloaded_error' || error.type === 'api_error')

export function phaseOf(block: { type: string; name?: string }) {
  if (block.type === 'thinking' || block.type === 'redacted_thinking') return 'thinking'
  if (block.type === 'server_tool_use') return block.name === 'web_search' ? 'searching' : 'fetching'
  if (block.type === 'tool_use') return 'saving'
  if (block.type === 'text') return 'writing'
  return null
}

function collectPages(content: Anthropic.Beta.BetaContentBlock[], pages: Page[]) {
  for (const block of content) {
    if (block.type !== 'web_fetch_tool_result' || block.content.type !== 'web_fetch_result') continue
    const { url, retrieved_at, content: doc } = block.content
    pages.push({
      url,
      text: doc.source.type === 'text' ? doc.source.data.toLowerCase().replace(/\s+/g, ' ') : '',
      retrievedAt: retrieved_at ? Date.parse(retrieved_at) : Date.now(),
    })
  }
}

function logBlock(block: Anthropic.Beta.BetaContentBlock, onEvent: (e: SearchEvent) => void) {
  if (block.type === 'server_tool_use') {
    const input = block.input as { query?: string; url?: string }
    if (block.name === 'web_search' && input.query) onEvent({ type: 'log', text: t.agent.searching(input.query) })
    if (block.name === 'web_fetch' && input.url) onEvent({ type: 'log', text: t.agent.opening(logUrl(input.url)) })
  }
  if (block.type === 'web_fetch_tool_result' && 'error_code' in block.content) {
    onEvent({ type: 'log', text: t.agent.pageFailed(block.content.error_code), tone: 'warn' })
  }
  if (block.type === 'web_search_tool_result' && !Array.isArray(block.content)) {
    onEvent({ type: 'log', text: t.agent.searchFailed(block.content.error_code), tone: 'warn' })
  }
}
