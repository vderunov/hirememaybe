// Fakes for the OpenAI Responses API, used with mockApi from ./api.ts.

type Item = Record<string, unknown> & { type: string }
type Usage = { input_tokens?: number; output_tokens?: number; cached_tokens?: number; cache_write_tokens?: number }

export const response = (output: Item[], { status = 'completed', usage = {} as Usage, error = null as unknown } = {}) => ({
  id: 'resp_test',
  object: 'response',
  created_at: 0,
  model: 'gpt-6.2-sol',
  status,
  error,
  incomplete_details: status === 'incomplete' ? { reason: 'max_output_tokens' } : null,
  output,
  parallel_tool_calls: true,
  tool_choice: 'auto',
  tools: [],
  usage: {
    input_tokens: usage.input_tokens ?? 10,
    input_tokens_details: { cached_tokens: usage.cached_tokens ?? 0, cache_write_tokens: usage.cache_write_tokens ?? 0 },
    output_tokens: usage.output_tokens ?? 5,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: 0,
  },
})

let n = 0
const id = (prefix: string) => `${prefix}_${++n}`

export const say = (text: string): Item => ({
  type: 'message',
  id: id('msg'),
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text, annotations: [] }],
})
export const refusal = (text = 'No.'): Item => ({
  type: 'message',
  id: id('msg'),
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'refusal', refusal: text }],
})
export const reasoning = (): Item => ({ type: 'reasoning', id: id('rs'), summary: [], encrypted_content: 'enc' })
export const call = (name: string, args: unknown, callId = id('call')): Item => ({
  type: 'function_call',
  id: id('fc'),
  call_id: callId,
  name,
  arguments: typeof args === 'string' ? args : JSON.stringify(args),
  status: 'completed',
})
export const search = (query: string | undefined, status = 'completed', extra: Record<string, unknown> = {}): Item => ({
  type: 'web_search_call',
  id: id('ws'),
  status,
  action: { type: 'search', query, ...extra },
})
export const openPage = (url: string | null, status = 'completed'): Item => ({
  type: 'web_search_call',
  id: id('ws'),
  status,
  action: { type: 'open_page', url },
})

const sseBody = (events: Record<string, unknown>[]) =>
  new Response(events.map((e, i) => `event: ${e.type}\ndata: ${JSON.stringify({ ...e, sequence_number: i })}\n\n`).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })

// A stream that starts, then fails with a server error event (the SDK raises an APIError without a status).
// The event is flat, as ResponseErrorEvent describes it.
export const streamError = (message = 'The server had an error') =>
  sseBody([
    { type: 'response.created', response: { ...response([]), status: 'in_progress' } },
    { type: 'error', code: 'server_error', message, param: null },
  ])

// The events up to each item, without the final lifecycle event.
const started = (resp: ReturnType<typeof response>) => [
  { type: 'response.created', response: { ...resp, status: 'in_progress', output: [] } },
  ...resp.output.flatMap((item, output_index) => [
    { type: 'response.output_item.added', output_index, item },
    { type: 'response.output_item.done', output_index, item },
  ]),
]

// The event stream the SDK reads: created, each item added and done, then the final lifecycle event.
export const stream = (resp: ReturnType<typeof response>) =>
  sseBody([
    ...started(resp),
    { type: resp.status === 'completed' ? 'response.completed' : `response.${resp.status}`, response: resp },
  ])

// A connection that drops after some items: no response.completed, so the response stays in_progress.
export const streamCut = (output: Item[] = []) => sseBody(started(response(output)))

export const openaiError = (status: number, code: string | null = null, message = 'error', type = 'error') =>
  new Response(JSON.stringify({ error: { message, type, code } }), {
    status,
    headers: { 'content-type': 'application/json', 'retry-after-ms': '1' },
  })
