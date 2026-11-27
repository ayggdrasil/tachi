// Google Gemini through its OpenAI-compatible endpoint: POST {base}/chat/completions with Authorization: Bearer <GEMINI_API_KEY>.
// Same wire format as Chat Completions (messages, tools, tool_calls, response_format), so the OpenAI mappers are reused.
// Gemini specifics handled here:
//   · thinking: Pro models only run with thinking (reasoning_effort 'none' is refused), Flash answers fastest without it;
//   · thought signatures: tool-calling turns carry `extra_content.google.thought_signature`, echoed back verbatim (fromOpenAIResponse keeps it);
//   · max_tokens (not max_completion_tokens).
import { LLMStopError } from './anthropic';
import { fromOpenAIResponse, toOpenAIMessages, toOpenAITools, type OpenAIChoice } from './openai';
import type { LLMRequest, LLMToolRequest, LLMToolResponse } from './types';

export const GEMINI_DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';
const baseUrl = () => (process.env.GEMINI_BASE_URL || GEMINI_DEFAULT_BASE).replace(/\/$/, '');

/** Reasoning effort per model: Pro needs thinking; Flash/Lite answer without it (faster for chat). */
export function geminiEffort(modelId: string): 'none' | 'low' {
  return /pro/i.test(modelId) ? 'low' : 'none';
}

const THINKING_ONLY = /only works in thinking mode|budget 0 is invalid/i;

async function postChat(body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const send = async (b: Record<string, unknown>) => fetch(`${baseUrl()}/chat/completions`, {
    method: 'POST', signal,
    headers: { Authorization: `Bearer ${process.env.GEMINI_API_KEY ?? ''}`, 'content-type': 'application/json' },
    body: JSON.stringify(b),
  });
  let res = await send(body);
  if (res.status === 400) {
    const text = await res.text();
    // a model that only runs with thinking (new Pro releases): ask again with a small thinking budget
    if (THINKING_ONLY.test(text) && body.reasoning_effort === 'none') res = await send({ ...body, reasoning_effort: 'low' });
    else throw new Error(`gemini 400: ${text.slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(`gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** Gemini sometimes fences JSON even in JSON mode: hand the caller the object text only. */
export function unfenceJson(text: string): string {
  const m = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i.exec(text);
  return m ? m[1] : text;
}

export async function geminiComplete(modelId: string, req: LLMRequest, signal: AbortSignal): Promise<string> {
  const messages: { role: string; content: unknown }[] = [{ role: 'system', content: req.system }];
  req.turns.forEach(t => messages.push({ role: t.role, content: t.text }));
  if (!req.turns.length) messages.push({ role: 'user', content: '(시작)' });
  if (req.images?.length) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        messages[i].content = [
          { type: 'text', text: String(messages[i].content) },
          ...req.images.map(im => ({ type: 'image_url', image_url: { url: `data:${im.mime};base64,${im.base64}` } })),
        ];
        break;
      }
    }
  }
  const body: Record<string, unknown> = { model: modelId, messages, max_tokens: Math.max(req.maxTokens, 2048), reasoning_effort: geminiEffort(modelId) };
  if (req.json) body.response_format = { type: 'json_object' };
  const data = (await postChat(body, signal)) as { choices?: OpenAIChoice[] };
  const choice = data.choices?.[0];
  const text = choice?.message?.content ?? '';
  if (!text.trim()) {
    if (choice?.finish_reason === 'length') throw new LLMStopError('max_tokens', 'gemini: length reached with no text');
    throw new Error('gemini: empty response');
  }
  return req.json ? unfenceJson(text) : text;
}

export async function geminiToolTurn(modelId: string, req: LLMToolRequest, signal: AbortSignal): Promise<LLMToolResponse> {
  const data = await postChat({
    model: modelId, messages: toOpenAIMessages(req.system, req.messages, 'gemini'), tools: toOpenAITools(req.tools), tool_choice: 'auto',
    max_tokens: Math.max(req.maxTokens, 2048), reasoning_effort: geminiEffort(modelId),
  }, signal);
  return fromOpenAIResponse(data as { choices?: OpenAIChoice[] }, 'gemini');
}
