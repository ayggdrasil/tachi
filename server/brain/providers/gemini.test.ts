// Gemini over its OpenAI-compatible endpoint: request shape, thinking-only fallback, JSON unfencing, tool calls with thought signatures.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GEMINI_DEFAULT_BASE, geminiComplete, geminiEffort, geminiToolTurn, unfenceJson } from './gemini';
import { toOpenAIMessages } from './openai';
import type { AgentMessage } from './types';

const realFetch = globalThis.fetch;
const savedKey = process.env.GEMINI_API_KEY;
afterEach(() => { globalThis.fetch = realFetch; if (savedKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = savedKey; delete process.env.GEMINI_BASE_URL; });
const req = { system: 's', turns: [{ role: 'user' as const, text: '안녕' }], maxTokens: 200 };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

test('gemini request: OpenAI-compatible endpoint, Bearer key, max_tokens >= 2048, effort by model', async () => {
  process.env.GEMINI_API_KEY = 'AIza-test';
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (u: unknown, init: RequestInit) => {
    calls.push({ url: String(u), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '반가워요' } }] });
  }) as typeof fetch;
  assert.equal(await geminiComplete('gemini-flash-latest', req, new AbortController().signal), '반가워요');
  await geminiComplete('gemini-pro-latest', { ...req, json: true }, new AbortController().signal);
  const [f, p] = calls;
  assert.equal(f.url, `${GEMINI_DEFAULT_BASE}/chat/completions`);
  assert.equal(f.headers.Authorization, 'Bearer AIza-test');
  assert.equal(f.body.model, 'gemini-flash-latest');
  assert.ok((f.body.max_tokens as number) >= 2048 && !('max_completion_tokens' in f.body));
  assert.equal(f.body.reasoning_effort, 'none');
  assert.equal(p.body.reasoning_effort, 'low', 'Pro only runs with thinking');
  assert.deepEqual(p.body.response_format, { type: 'json_object' });
  assert.equal(geminiEffort('gemini-3.8-flash'), 'none');
});

test('gemini: a thinking-only model refusing effort none is asked again with low; other 400s throw', async () => {
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_u: unknown, init: RequestInit) => {
    const b = JSON.parse(String(init.body)); bodies.push(b);
    if (b.reasoning_effort === 'none') return json([{ error: { code: 400, message: 'Budget 0 is invalid. This model only works in thinking mode.' } }], 400);
    return json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch;
  assert.equal(await geminiComplete('gemini-4-argon', req, new AbortController().signal), 'ok');
  assert.deepEqual(bodies.map(b => b.reasoning_effort), ['none', 'low']);
  globalThis.fetch = (async () => json({ error: { message: 'API key not valid' } }, 400)) as typeof fetch;
  await assert.rejects(geminiComplete('gemini-flash-latest', req, new AbortController().signal), /^Error: gemini 400: .*API key not valid/);
});

test('gemini JSON mode: fenced JSON is unwrapped', async () => {
  assert.equal(unfenceJson('```json\n{"a":1}\n```'), '{"a":1}');
  assert.equal(unfenceJson('{"a":1}'), '{"a":1}');
  globalThis.fetch = (async () => json({ choices: [{ message: { content: '```json\n{"text":"안녕"}\n```' } }] })) as typeof fetch;
  assert.equal(await geminiComplete('gemini-flash-latest', { ...req, json: true }, new AbortController().signal), '{"text":"안녕"}');
});

test('gemini tool turn: tools sent, tool calls parsed, thought signatures echoed back verbatim', async () => {
  const sig = { google: { thought_signature: 'EpABCq...sig' } };
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_u: unknown, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return json({ choices: [{ finish_reason: 'tool_calls', message: {
      role: 'assistant', content: null,
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'find_place', arguments: '{"query":"불국사"}' }, extra_content: sig }],
    } }] });
  }) as typeof fetch;
  const tools = [{ name: 'find_place', description: 'find a place', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }];
  const r = await geminiToolTurn('gemini-flash-latest', { system: 'sys', messages: [{ role: 'user', text: '불국사 가는 길' }], tools, maxTokens: 500 }, new AbortController().signal);
  assert.equal(r.stop, 'tool_use');
  assert.deepEqual(r.toolCalls, [{ id: 'call_1', name: 'find_place', input: { query: '불국사' } }]);
  assert.equal(r.raw?.provider, 'gemini');
  assert.deepEqual((bodies[0].tools as { function: { name: string } }[])[0].function.name, 'find_place');
  assert.equal(bodies[0].tool_choice, 'auto');
  // next turn: the assistant message goes back exactly as Gemini sent it (signature included), then the tool result
  const convo: AgentMessage[] = [
    { role: 'user', text: '불국사 가는 길' },
    { role: 'assistant', toolCalls: r.toolCalls, raw: r.raw as { provider: 'gemini'; content: unknown } },
    { role: 'tool', results: [{ callId: 'call_1', name: 'find_place', content: '{"name":"불국사"}' }] },
  ];
  const wire = toOpenAIMessages('sys', convo, 'gemini');
  const asst = wire[2] as { tool_calls: { extra_content: unknown }[] };
  assert.deepEqual(asst.tool_calls[0].extra_content, sig);
  assert.deepEqual(wire[3], { role: 'tool', tool_call_id: 'call_1', content: '{"name":"불국사"}' });
  // an OpenAI raw message is not replayed as a Gemini one (rebuilt from tool calls instead)
  const cross = toOpenAIMessages('sys', [{ role: 'assistant', toolCalls: r.toolCalls, raw: { provider: 'openai', content: { role: 'assistant', bogus: true } } }], 'gemini');
  assert.ok(!('bogus' in (cross[1] as Record<string, unknown>)));
});
