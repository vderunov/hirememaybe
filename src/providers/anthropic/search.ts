import Anthropic from '@anthropic-ai/sdk'
import { searchSystem, userMessage } from '../../agent/prompt.ts'
import { finalSummary, newRun, overLimit, type Page, recheck, SAVE_JOBS, type SearchEvent, saveJobs } from '../../agent/search.ts'
import type { Criteria } from '../../criteria.ts'
import { t } from '../../i18n.ts'
import { emptyUsage } from '../../lib/cost.ts'
import { allowedDomains, type Sources, searchTargets } from '../../sources.ts'
import { addUsage, createClient, describeError, fallbackParams, isHaiku } from './client.ts'

const saveJobsTool = {
  name: SAVE_JOBS.name,
  description: SAVE_JOBS.description,
  strict: true,
  eager_input_streaming: true,
  input_schema: SAVE_JOBS.schema,
}

// Claude's per-request tool limits are reset on every response; the agent should carry on, not stop.
const SYSTEM = searchSystem([
  'Each of your responses can open only about 10 pages. If a fetch fails with max_uses_exceeded, call save_jobs with what you have so far (an empty list is fine): the limit resets on your next response, so you can go on with the remaining sources.',
])

const MAX_TURNS = 20
const TASK_BUDGET = 200_000
// max_uses counts per API request, and every turn is a new request. So the per-run limits are enforced
// in overLimit from usage.server_tool_use; tools stay identical across turns (editing them breaks the cache).
const PER_REQUEST = { search: 4, fetch: 10 }

export async function runSearch({
  apiKey,
  model,
  criteria,
  sources,
  signal,
  onEvent,
}: {
  apiKey: string
  model: string
  criteria: Criteria
  sources: Sources
  signal: AbortSignal
  onEvent: (event: SearchEvent) => void
}) {
  const client = createClient(apiKey)
  const domains = allowedDomains(sources)
  const targets = searchTargets(sources)
  const haiku = isHaiku(model)
  const fallback = fallbackParams(model)
  const tools = [
    {
      type: haiku ? ('web_search_20250305' as const) : ('web_search_20260209' as const),
      name: 'web_search' as const,
      max_uses: PER_REQUEST.search,
      allowed_domains: domains,
    },
    {
      type: haiku ? ('web_fetch_20250910' as const) : ('web_fetch_20260209' as const),
      name: 'web_fetch' as const,
      max_uses: PER_REQUEST.fetch,
      allowed_domains: domains,
      max_content_tokens: 20_000,
    },
    saveJobsTool,
  ]

  const messages: Anthropic.Beta.BetaMessageParam[] = [
    { role: 'user', content: userMessage(criteria, sources, new Date().toISOString().slice(0, 10)) },
  ]
  const run = newRun(targets)
  let usage = emptyUsage()
  let retries = 0

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      if (overLimit(usage, run.seen.size, model)) return { ok: true as const, usage, summary: t.agent.limitReached }
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: 16_000,
          system: SYSTEM,
          tools,
          messages,
          // Each turn resends the fetched pages; caching makes those re-reads cost a tenth.
          cache_control: { type: 'ephemeral' },
          output_config: { effort: 'medium', task_budget: { type: 'tokens', total: TASK_BUDGET } },
          ...fallback,
          betas: ['task-budgets-2026-03-13', ...(fallback.betas ?? [])],
        },
        { signal },
      )
      onEvent({ type: 'progress', phase: 'thinking', step: turn + 1 })
      // A block's start arrives as soon as the model begins it; its result can come much later
      // (bot-protected pages time out), so this keeps the user informed during long silences.
      stream.on('streamEvent', event => {
        const phase = event.type === 'content_block_start' ? phaseOf(event.content_block) : null
        if (phase) onEvent({ type: 'progress', phase, step: turn + 1 })
      })
      stream.on('contentBlock', block => logBlock(block, onEvent))

      let message: Anthropic.Beta.BetaMessage
      try {
        message = await stream.finalMessage()
        retries = 0
      } catch (error) {
        // With eager input streaming an unparseable tool input or a dropped connection rejects here; retry the turn.
        if (error instanceof Anthropic.APIError || retries++ >= 2) throw error
        onEvent({ type: 'log', text: t.agent.retrying, tone: 'warn' })
        turn--
        continue
      }

      usage = addUsage(usage, message.usage)
      collectPages(message.content, run.pages)
      onEvent({ type: 'usage', usage })

      if (message.stop_reason === 'refusal') return { ok: false as const, usage, message: t.agent.refused }
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: message.content })
        continue
      }

      const calls = message.content.filter(b => b.type === 'tool_use')
      if (calls.length === 0) {
        // Only the text after the last tool activity: earlier text blocks are the model's running notes
        // between tool calls ("Now SoftServe via search."), not the summary.
        const lastTool = message.content.findLastIndex(b => b.type !== 'text')
        const summary = message.content
          .slice(lastTool + 1)
          .filter(b => b.type === 'text')
          .map(b => b.text.trim())
          .join('\n\n')
        return { ok: true as const, usage, summary: finalSummary(summary) }
      }
      if (message.stop_reason === 'max_tokens') return { ok: false as const, usage, message: t.agent.cutOff }

      messages.push({ role: 'assistant', content: message.content })
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = calls.map(call => {
        if (call.name !== SAVE_JOBS.name)
          return { type: 'tool_result', tool_use_id: call.id, is_error: true, content: 'Unknown tool' }
        return { type: 'tool_result', tool_use_id: call.id, content: saveJobs(call.input, run, onEvent) }
      })
      messages.push({ role: 'user', content: results })
    }
    return { ok: true as const, usage, summary: t.agent.turnLimit }
  } catch (error) {
    if (error instanceof Anthropic.APIUserAbortError || signal.aborted)
      return { ok: true as const, usage, summary: t.agent.stopped, stopped: true }
    return { ok: false as const, usage, message: describeError(error) }
  } finally {
    recheck(run, onEvent)
  }
}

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
    if (block.name === 'web_fetch' && input.url)
      onEvent({ type: 'log', text: t.agent.opening(input.url.replace(/^https?:\/\//, '').slice(0, 90)) })
  }
  if (block.type === 'web_fetch_tool_result' && 'error_code' in block.content) {
    onEvent({ type: 'log', text: t.agent.pageFailed(block.content.error_code), tone: 'warn' })
  }
  if (block.type === 'web_search_tool_result' && !Array.isArray(block.content)) {
    onEvent({ type: 'log', text: t.agent.searchFailed(block.content.error_code), tone: 'warn' })
  }
}
