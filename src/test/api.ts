import { vi } from 'vitest'

type Block = Record<string, unknown> & { type: string }
type Usage = Partial<{
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
  server_tool_use: { web_search_requests: number; web_fetch_requests: number }
}>

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

// 1 ms retry delay (the SDK ignores 0), so tests of retried statuses stay fast.
export const apiError = (status: number, type = 'api_error', message = 'error') =>
  json({ type: 'error', error: { type, message } }, status, { 'retry-after-ms': '1' })

export const message = (content: Block[], stop_reason = 'end_turn', usage: Usage = {}) => ({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-5',
  content,
  stop_reason,
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5, ...usage },
})

export const text = (value: string): Block => ({ type: 'text', text: value })
export const toolUse = (name: string, input: unknown, id = `toolu_${name}`): Block => ({ type: 'tool_use', id, name, input })
export const serverToolUse = (name: string, input: unknown, id = `srvtoolu_${name}`): Block => ({
  type: 'server_tool_use',
  id,
  name,
  input,
})

export function sse(msg: ReturnType<typeof message>) {
  const events: Record<string, unknown>[] = [{ type: 'message_start', message: { ...msg, content: [], stop_reason: null } }]
  msg.content.forEach((block, index) => {
    if (block.type === 'tool_use' || block.type === 'server_tool_use') {
      events.push({ type: 'content_block_start', index, content_block: { ...block, input: {} } })
      events.push({
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) },
      })
    } else if (block.type === 'text') {
      // Citations stream as their own deltas, after a start block with an empty list.
      const citations = (block.citations ?? null) as unknown[] | null
      events.push({
        type: 'content_block_start',
        index,
        content_block: { type: 'text', text: '', ...(citations && { citations: [] }) },
      })
      events.push({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } })
      for (const citation of citations ?? [])
        events.push({ type: 'content_block_delta', index, delta: { type: 'citations_delta', citation } })
    } else {
      events.push({ type: 'content_block_start', index, content_block: block })
    }
    events.push({ type: 'content_block_stop', index })
  })
  events.push({ type: 'message_delta', delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: msg.usage })
  events.push({ type: 'message_stop' })
  const body = events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

type Reply = Response | Error | ((body: Record<string, unknown>) => Response | Error | Promise<Response | Error>)

// Replaces fetch: answers requests with the given replies in order (the last one repeats)
// and records each request body and headers for assertions.
export function mockApi(...replies: Reply[]) {
  const requests: { url: string; body: Record<string, unknown>; headers: Headers }[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    const body = init?.body ? JSON.parse(String(init.body)) : {}
    // The SDK may pass a Headers object from another realm (jsdom vs Node); copy it entry by entry.
    const headers = new Headers()
    const raw = init?.headers as Headers | Record<string, string> | undefined
    if (raw && typeof raw.forEach === 'function')
      (raw as Headers).forEach((v, k) => {
        headers.set(k, v)
      })
    else if (raw) for (const [k, v] of Object.entries(raw)) headers.set(k, String(v))
    requests.push({ url, body, headers })
    const reply = replies[Math.min(requests.length - 1, replies.length - 1)]
    const result = typeof reply === 'function' ? await reply(body) : reply
    if (result instanceof Error) throw result
    // A fresh Response each time: cancelling a clone() branch never settles while the original is unread.
    return new Response(await result.clone().text(), { status: result.status, headers: result.headers })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { requests, fetchMock }
}
