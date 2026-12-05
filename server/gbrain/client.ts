// Minimal MCP client for `gbrain serve --http` (stateless streamable HTTP): one `tools/call` per request.
// Used only by the one-way sync to a family's own GBrain (sync.ts). Tachi never reads memories back from GBrain.

export interface GbrainOptions {
  /** Full MCP endpoint of the family's own brain, e.g. http://127.0.0.1:3131/mcp */
  url: string;
  token: string;
  /** Every page Tachi writes lives under `<prefix>/` (default 'tachi'); the sync deletes only inside that subtree. */
  prefix?: string;
  /** Deadline for one write (ms). */
  timeoutMs?: number;
}

/** TACHI_GBRAIN_URL + TACHI_GBRAIN_TOKEN (+ _PREFIX, _TIMEOUT_MS) → sync options; undefined when not configured. */
export function gbrainOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): GbrainOptions | undefined {
  const url = env.TACHI_GBRAIN_URL?.trim();
  const token = env.TACHI_GBRAIN_TOKEN?.trim();
  if (!url || !token) return undefined;
  const t = Number(env.TACHI_GBRAIN_TIMEOUT_MS);
  return { url, token, prefix: env.TACHI_GBRAIN_PREFIX?.trim() || 'tachi', timeoutMs: Number.isFinite(t) && t > 0 ? t : 10_000 };
}

export class GbrainError extends Error {
  override name = 'GbrainError';
  constructor(readonly code: string, message: string) { super(message); }
}

interface RpcMessage {
  id?: number;
  result?: { isError?: boolean; content?: { type: string; text?: string }[] };
  error?: { code: number; message: string };
}

/** JSON-RPC message with `id` from a JSON body or an SSE stream (`event: message` / `data: …`, multi-line data joined). */
export function parseRpcResponse(raw: string, id: number): RpcMessage {
  const bodies: string[] = [];
  if (raw.trimStart().startsWith('{')) bodies.push(raw);
  else {
    for (const block of raw.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, ''));
      if (data.length) bodies.push(data.join('\n'));
    }
  }
  for (const b of bodies.reverse()) {
    try { const m = JSON.parse(b) as RpcMessage; if (m && m.id === id) return m; } catch { /* not JSON */ }
  }
  throw new GbrainError('bad_response', 'gbrain: unreadable MCP response');
}

export class GbrainClient {
  private seq = 0;
  constructor(private url: string, private token: string) {}

  async call<T = unknown>(tool: string, args: Record<string, unknown>, timeoutMs: number): Promise<T> {
    const id = ++this.seq;
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: args } }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
      throw new GbrainError(timedOut ? 'timeout' : 'unreachable', `gbrain ${tool}: ${timedOut ? `no answer within ${timeoutMs}ms` : (e instanceof Error ? e.message : String(e))}`);
    }
    const raw = await res.text();
    if (!res.ok) throw new GbrainError(res.status === 401 || res.status === 403 ? 'unauthorized' : `http_${res.status}`, `gbrain ${tool}: HTTP ${res.status}`);
    const msg = parseRpcResponse(raw, id);
    if (msg.error) throw new GbrainError(`rpc_${msg.error.code}`, `gbrain ${tool}: ${msg.error.message}`);
    const text = msg.result?.content?.find(c => c.type === 'text')?.text ?? '';
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* plain text result */ }
    if (msg.result?.isError) {
      const b = (body && typeof body === 'object' ? body : {}) as { code?: string; error?: string; message?: string };
      throw new GbrainError(b.code ?? b.error ?? 'tool_error', `gbrain ${tool}: ${b.message ?? text.slice(0, 200)}`);
    }
    return body as T;
  }
}
