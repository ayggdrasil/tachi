import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import type { ModelOption } from '../../shared/types';
import type { ChatTurn } from './contract';
import { LLMStopError, anthropicComplete, anthropicToolTurn } from './providers/anthropic';
import { openaiComplete, openaiToolTurn } from './providers/openai';
import { geminiComplete, geminiToolTurn } from './providers/gemini';
import type { LLMImage, LLMRequest, LLMToolRequest, LLMToolResponse } from './providers/types';

/** Per-call deadline. TACHI_LLM_TIMEOUT_MS wins; otherwise 7 s, and 15 s for Gemini (a two-sentence Korean reply takes ~6 s). */
export const llmTimeoutMs = (provider?: string): number => {
  const n = Number(process.env.TACHI_LLM_TIMEOUT_MS);
  if (Number.isFinite(n) && n > 0) return n;
  return provider === 'gemini' ? 15_000 : 7_000;
};
export const LLM_TIMEOUT_MS = 7_000;

// ── per-provider circuit breaker ───────────────────────────────────────────
const BREAKER_THRESHOLD = 2;
const BREAKER_COOLDOWN_MS = 60_000;
const breakers = new Map<string, { failures: number; openUntil: number }>();
export function circuitOpen(provider: string): boolean {
  const b = breakers.get(provider);
  return !!b && b.openUntil > Date.now();
}
function recordFailure(provider: string, e: unknown): void {
  const b = breakers.get(provider) ?? { failures: 0, openUntil: 0 };
  b.failures += 1;
  if (b.failures >= BREAKER_THRESHOLD && b.openUntil <= Date.now()) {
    b.openUntil = Date.now() + BREAKER_COOLDOWN_MS;
    console.warn(`[brain] ${provider} failed ${b.failures}x in a row (${e instanceof Error ? e.message : String(e)}); using demo heuristic for ${BREAKER_COOLDOWN_MS / 1000}s`);
  }
  breakers.set(provider, b);
}
/** Open a provider's breaker immediately (failed preflight), so the first live step does not wait on a dead provider. */
export function openCircuit(provider: string, reason?: string): void {
  breakers.set(provider, { failures: BREAKER_THRESHOLD, openUntil: Date.now() + BREAKER_COOLDOWN_MS });
  console.warn(`[brain] ${provider} circuit opened${reason ? ` (${reason})` : ''}; using demo heuristic for ${BREAKER_COOLDOWN_MS / 1000}s`);
}
export const resetCircuit = (provider?: string): void => { if (provider) breakers.delete(provider); else breakers.clear(); };

const MAX_IMAGE_BYTES = 4.5 * 1024 * 1024;

export interface CompleteInput { system: string; turns: ChatTurn[]; images?: LLMImage[]; json?: boolean; maxTokens: number; timeoutMs?: number }

export async function complete(option: ModelOption, input: CompleteInput): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), input.timeoutMs ?? llmTimeoutMs(option.provider));
  try {
    const { timeoutMs: _t, ...req } = input as CompleteInput & LLMRequest;
    let out: string;
    if (option.provider === 'anthropic') out = await anthropicComplete(option.modelId, req, ctrl.signal);
    else if (option.provider === 'openai') out = await openaiComplete(option.modelId, req, ctrl.signal);
    else if (option.provider === 'gemini') out = await geminiComplete(option.modelId, req, ctrl.signal);
    else throw new Error('no provider');
    breakers.delete(option.provider);
    return out;
  } catch (e) {
    if (e instanceof LLMStopError) console.warn(`[brain] ${option.provider} ${e.reason}: ${e.message}`);
    recordFailure(option.provider, e);
    throw e;
  } finally { clearTimeout(timer); }
}

/**
 * One tool-use turn against the option's provider, with a per-call timeout (and an optional outer signal for the loop deadline).
 * Shares the circuit breaker with `complete()`, so a dead provider also stops the agent loop.
 */
export async function completeToolTurn(option: ModelOption, req: LLMToolRequest, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<LLMToolResponse> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? llmTimeoutMs(option.provider));
  const onOuter = () => ctrl.abort();
  if (opts.signal) { if (opts.signal.aborted) ctrl.abort(); else opts.signal.addEventListener('abort', onOuter, { once: true }); }
  try {
    let out: LLMToolResponse;
    if (option.provider === 'anthropic') out = await anthropicToolTurn(option.modelId, req, ctrl.signal);
    else if (option.provider === 'openai') out = await openaiToolTurn(option.modelId, req, ctrl.signal);
    else if (option.provider === 'gemini') out = await geminiToolTurn(option.modelId, req, ctrl.signal);
    else throw new Error('no provider');
    breakers.delete(option.provider);
    return out;
  } catch (e) {
    if (e instanceof LLMStopError) console.warn(`[brain] ${option.provider} ${e.reason}: ${e.message}`);
    // Only an outage trips the shared breaker. A refusal is a policy answer, a 400/404/422 means this tool request
    // was rejected (the loop falls back on its own), and the loop's own deadline is not the provider's fault:
    // none of them may switch ordinary chat to the demo brain for a minute.
    const rejected = e instanceof Error && /^(openai|anthropic|gemini) (400|404|422)\b/.test(e.message);
    const loopDeadline = !!opts.signal?.aborted;
    if (!(e instanceof LLMStopError && e.reason === 'refusal') && !rejected && !loopDeadline) recordFailure(option.provider, e);
    else if (rejected) console.warn(`[brain] ${option.provider} tool request rejected: ${(e as Error).message.slice(0, 160)}`);
    throw e;
  } finally { clearTimeout(timer); opts.signal?.removeEventListener('abort', onOuter); }
}

export function loadImage(path?: string): LLMImage | undefined {
  if (!path) return undefined;
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > MAX_IMAGE_BYTES || st.size === 0) return undefined;
    const ext = extname(path).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : undefined;
    if (!mime) return undefined;
    return { mime, base64: readFileSync(path).toString('base64') };
  } catch { return undefined; }
}

/** Strip code fences, find the first balanced {...} and parse it. */
export function extractJson(raw: string): unknown {
  let t = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const start = t.indexOf('{');
  if (start < 0) throw new Error('no JSON object in response');
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return JSON.parse(t.slice(start, i + 1)); }
  }
  throw new Error('unbalanced JSON in response');
}

export async function completeJson<T = Record<string, unknown>>(option: ModelOption, input: Omit<CompleteInput, 'json'>): Promise<T> {
  const raw = await complete(option, { ...input, json: true });
  const v = extractJson(raw);
  if (!v || typeof v !== 'object') throw new Error('JSON is not an object');
  return v as T;
}

// ── validation helpers ────────────────────────────────────────────────────
export const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
export const strArr = (v: unknown, maxItems: number, maxLen: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map(x => x.trim().slice(0, maxLen)).slice(0, maxItems) : [];
