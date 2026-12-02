import Anthropic from '@anthropic-ai/sdk'
import type { Criteria } from '../criteria.ts'
import { t } from '../i18n.ts'
import { addUsage, emptyUsage, estimateCost, type Usage } from '../lib/cost.ts'
import { plainText } from '../lib/text.ts'
import { parseUrl, sanitizeJob } from '../lib/validate.ts'
import { isHaiku, modelInfo } from '../settings.ts'
import { allowedDomains, onTarget, type Sources, searchTargets } from '../sources.ts'
import { createClient, describeError, fallbackParams } from './client.ts'
import { SYSTEM, userMessage } from './prompt.ts'

export type Job = {
  url: string
  title: string
  company: string
  host: string
  location: string | null
  remote: boolean | null
  seniority: string | null
  salary: string | null
  postedAt: string | null // YYYY-MM-DD, when the vacancy was published, if the page says
  matchScore: number
  matchReason: string
  // Seen on a page fetched in this run, not only in search results or an old cached copy.
  verified: boolean
}

export type Phase = 'thinking' | 'searching' | 'fetching' | 'saving' | 'writing'

export type SearchEvent =
  | { type: 'log'; text: string; tone?: 'ok' | 'warn' }
  | { type: 'jobs'; jobs: Job[] }
  | { type: 'usage'; usage: Usage }
  | { type: 'progress'; phase: Phase; step: number }

const SAVE = 'save_jobs'
const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] }

const saveJobs = {
  name: SAVE,
  description: 'Save vacancies you found so the user sees them right away. Call after each source.',
  strict: true,
  eager_input_streaming: true,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['jobs'],
    properties: {
      jobs: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'url',
            'title',
            'company',
            'location',
            'remote',
            'seniority',
            'salary',
            'postedAt',
            'matchScore',
            'matchReason',
          ],
          properties: {
            url: { type: 'string', description: 'Direct URL of the vacancy page' },
            title: { type: 'string' },
            company: {
              type: 'string',
              description:
                'Employer as named on the page. Empty if the page does not name it: never the job board or a placeholder',
            },
            location: { ...nullableString, description: 'City or country, as written in the vacancy' },
            remote: { anyOf: [{ type: 'boolean' }, { type: 'null' }] },
            seniority: { ...nullableString, description: 'junior, middle, senior, lead, ...' },
            salary: {
              ...nullableString,
              description: 'Amount as written, e.g. "$3000–4500". null if the page shows no numbers: no placeholders',
            },
            postedAt: {
              ...nullableString,
              description:
                'Publication date as YYYY-MM-DD if the page shows it; convert "3 days ago" using today\'s date. null if unknown',
            },
            matchScore: { type: 'integer', description: '0-100' },
            matchReason: { type: 'string', description: `1-2 sentences in ${t.languageName}` },
          },
        },
      },
    },
  },
}

const MAX_TURNS = 20
const TASK_BUDGET = 200_000
// max_uses counts per API request, and every turn is a new request. So the per-run limits are enforced
// here from usage.server_tool_use; tools stay identical across turns (editing them breaks the cache).
const PER_REQUEST = { search: 4, fetch: 10 }
const PER_RUN = { search: 10, fetch: 30 }
const MAX_JOBS_PER_CALL = 30
const MAX_JOBS_PER_RUN = 150
const MAX_SUMMARY = 600
// A fetched copy older than this may come from a cache and show a vacancy that has since closed.
const FRESH_MS = 3 * 24 * 60 * 60 * 1000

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
  const maxCost = modelInfo(model).maxCost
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
    saveJobs,
  ]

  const messages: Anthropic.Beta.BetaMessageParam[] = [
    { role: 'user', content: userMessage(criteria, sources, new Date().toISOString().slice(0, 10)) },
  ]
  const seen = new Set<string>()
  const pages: Page[] = []
  let usage = emptyUsage()
  let retries = 0

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      // A prompt-injected page can try to keep the agent busy: stop on pages, searches, jobs or money.
      if (
        usage.webFetches >= PER_RUN.fetch ||
        usage.webSearches >= PER_RUN.search ||
        seen.size >= MAX_JOBS_PER_RUN ||
        estimateCost(usage, model) >= maxCost
      )
        return { ok: true as const, usage, summary: t.agent.limitReached }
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
      collectPages(message.content, pages)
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
          .trim()
        return { ok: true as const, usage, summary: shorten(plainText(summary), MAX_SUMMARY) }
      }
      if (message.stop_reason === 'max_tokens') return { ok: false as const, usage, message: t.agent.cutOff }

      messages.push({ role: 'assistant', content: message.content })
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = calls.map(call => {
        if (call.name !== SAVE) return { type: 'tool_result', tool_use_id: call.id, is_error: true, content: 'Unknown tool' }
        const raw = (call.input as { jobs?: unknown }).jobs
        const { jobs: accepted, rejected } = acceptJobs(Array.isArray(raw) ? raw.slice(0, MAX_JOBS_PER_CALL) : [], targets, seen)
        const checked = accepted.map(job => ({ ...job, verified: isVerified(job, pages) }))
        if (checked.length) onEvent({ type: 'jobs', jobs: checked })
        const unverified = checked.filter(job => !job.verified).length
        onEvent({ type: 'log', text: t.agent.saved(checked.length, unverified), tone: unverified ? 'warn' : 'ok' })
        // Counts only: echoing model-chosen URLs back would give them the authority of a tool result.
        const note = rejected ? ` Rejected ${rejected} (invalid or not on an allowed source).` : ''
        return { type: 'tool_result', tool_use_id: call.id, content: `Saved ${accepted.length}.${note}` }
      })
      messages.push({ role: 'user', content: results })
    }
    return { ok: true as const, usage, summary: t.agent.turnLimit }
  } catch (error) {
    if (error instanceof Anthropic.APIUserAbortError || signal.aborted)
      return { ok: true as const, usage, summary: t.agent.stopped, stopped: true }
    return { ok: false as const, usage, message: describeError(error) }
  }
}

export function shorten(text: string, max: number) {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  const space = cut.search(/\s\S*$/)
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

export function phaseOf(block: { type: string; name?: string }) {
  if (block.type === 'thinking' || block.type === 'redacted_thinking') return 'thinking'
  if (block.type === 'server_tool_use') return block.name === 'web_search' ? 'searching' : 'fetching'
  if (block.type === 'tool_use') return 'saving'
  if (block.type === 'text') return 'writing'
  return null
}

type Page = { url: string; text: string; retrievedAt: number }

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

// Checked on our side, not trusted from the model: a fresh page from this run must be the vacancy itself,
// or a feed or listing that links to it or names it.
export function isVerified(job: Pick<Job, 'url' | 'title'>, pages: Page[], now = Date.now()) {
  const path = new URL(job.url).pathname.toLowerCase()
  const title = job.title.toLowerCase().replace(/\s+/g, ' ')
  return pages.some(page => {
    if (!(now - page.retrievedAt <= FRESH_MS)) return false
    const fetched = parseUrl(page.url, { keepQuery: true })
    if (typeof fetched !== 'string' && fetched.url === job.url) return true
    return (path.length > 1 && page.text.includes(path)) || (title.length >= 8 && page.text.includes(title))
  })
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

// Tool input is model output shaped by untrusted pages: validate every field, and keep only URLs on the chosen sources.
export function acceptJobs(raw: unknown[], targets: { host: string; url: string }[], seen: Set<string>) {
  const jobs: Omit<Job, 'verified'>[] = []
  let rejected = 0
  for (const r of raw) {
    const job = sanitizeJob(r)
    if (!job || !onTarget(targets, job.url)) {
      rejected++
      continue
    }
    if (seen.has(job.url)) continue
    seen.add(job.url)
    jobs.push(job)
  }
  return { jobs, rejected }
}
