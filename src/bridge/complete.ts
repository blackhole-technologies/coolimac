// Answering one model request with Claude, for a repository the person has let use their Claude.
//
// Ported on 28 November 2026 from the owner's BitTube (apps/bridge/src/complete.ts). BitTube asks Claude through
// Anthropic's Agent SDK; here the `claude` program is asked directly, as the code reader asks it (reader/ai.ts),
// so nothing new is installed. As there: no tools, no settings of the repository's, no connected servers, no
// saved session, in an empty folder of the app's own. Only the model answers. Functions the repository offers
// come back as calls for the repository to run.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { claudePath } from '../reader/ai.ts';

export interface Image { mediaType: string; data: string }
export interface ToolCall { id: string; name: string; arguments: Record<string, unknown> }
export interface Turn { role: 'user' | 'assistant' | 'tool'; text: string; images?: Image[]; toolCalls?: ToolCall[]; toolCallId?: string; toolName?: string }
export interface ToolDef { name: string; description: string; parameters: Record<string, unknown> }
export interface Completion {
  system: string; turns: Turn[]; tools: ToolDef[];
  toolChoice?: 'auto' | 'required' | 'none' | { name: string };
  json?: Record<string, unknown> | null;
  model?: string;
}
export interface Answer { text: string; toolCalls: ToolCall[]; usage: { input: number; output: number }; model: string; stop: 'end' | 'tool_calls' }
export interface Engine { claudeBin: string | null; workDir: string }
export class CompletionError extends Error {}

const FRAME = [
  "You are the language model behind an app's API call. The app sent the system instructions above and the conversation below; answer as the assistant in that conversation, in the app's own terms.",
  'You have no tools of your own here: no files, no shell, no web.',
].join(' ');

function toolsText(tools: ToolDef[], choice: Completion['toolChoice']): string {
  const rule = choice === 'required' ? 'You must call at least one function in this reply.'
    : choice === 'none' ? 'Do not call any function in this reply.'
      : typeof choice === 'object' ? `You must call the function ${choice.name} in this reply.`
        : 'Call a function when the conversation needs what it does; otherwise just reply.';
  return [
    "The app offers these functions. You can't run them: you call one by listing it in tool_calls with its arguments, the app runs it, and its result comes back to you in a later message.",
    rule,
    ...tools.map((t) => `- ${t.name}: ${t.description}\n  arguments (JSON Schema): ${JSON.stringify(t.parameters)}`),
  ].join('\n');
}

/** The conversation as one prompt: the app sends the whole conversation each time. Images are named, not shown. */
export function transcript(turns: Turn[]): string {
  let n = 0;
  const parts = turns.map((t) => {
    const pics = (t.images ?? []).map(() => `[image ${++n}, not shown]`);
    if (t.role === 'tool') return `<tool_result call="${t.toolCallId ?? ''}" function="${t.toolName ?? ''}">\n${t.text}\n</tool_result>`;
    const calls = (t.toolCalls ?? []).map((c) => `<tool_call id="${c.id}" function="${c.name}">${JSON.stringify(c.arguments)}</tool_call>`);
    return `<${t.role}>\n${[t.text, ...pics, ...calls].filter(Boolean).join('\n')}\n</${t.role}>`;
  });
  return `<conversation>\n${parts.join('\n')}\n</conversation>\n\nWrite the assistant's next message.`;
}

function replySchema(tools: ToolDef[]): Record<string, unknown> {
  return { type: 'object', properties: { reply: { type: 'string' }, tool_calls: { type: 'array', items: { type: 'object', properties: { name: { type: 'string', enum: tools.map((t) => t.name) }, arguments: { type: 'object' } }, required: ['name', 'arguments'] } } }, required: ['reply', 'tool_calls'] };
}

/** The Claude model for the model a repository names: its family, so one written for an older Claude gets the current one. */
export function familyOf(model: string | undefined): string | null {
  return /claude/i.test(model ?? '') ? (/(opus|sonnet|haiku|fable)/i.exec(model!)?.[1]?.toLowerCase() ?? null) : null;
}
const newId = (): string => `call_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;

/** Answers one request. Streaming is given as one piece at the end (`onText` is called once). */
export function complete(req: Completion, engine: Engine, signal: AbortSignal, onText?: (delta: string) => void): Promise<Answer> {
  const tools = req.toolChoice === 'none' ? [] : req.tools;
  const structured = tools.length > 0 || !!req.json;
  const system = [req.system.trim(), FRAME, tools.length ? toolsText(tools, req.toolChoice) : '', req.json ? 'Reply with JSON that matches the schema you are given.' : ''].filter(Boolean).join('\n\n');
  const args = ['-p', '--output-format', 'json', '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--setting-sources', 'user', '--no-session-persistence', '--system-prompt', system];
  if (familyOf(req.model)) args.push('--model', familyOf(req.model)!);
  if (structured) args.push('--json-schema', JSON.stringify(tools.length ? replySchema(tools) : req.json));
  return new Promise((done, fail) => {
    if (!engine.claudeBin) { fail(new CompletionError('Claude is not on this Mac.')); return; }
    try { mkdirSync(engine.workDir, { recursive: true, mode: 0o700 }); } catch { /* reported by spawn */ }
    const child = spawn(engine.claudeBin, args, { cwd: engine.workDir, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    const stop = (): void => { try { child.kill('SIGKILL'); } catch { /* gone */ } };
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, 300_000);
    child.stdout.on('data', (b: Buffer) => { if (out.length < 8_000_000) out += b.toString(); });
    child.on('error', (e) => { clearTimeout(timer); fail(new CompletionError(`Claude could not be started: ${e.message}`)); });
    child.stdin.on('error', () => { /* it ended early; the exit says how */ });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (signal.aborted) { fail(new CompletionError('The request was cancelled.')); return; }
      let r: { is_error?: boolean; result?: unknown; structured_output?: unknown; usage?: Record<string, number>; modelUsage?: Record<string, unknown> };
      try { r = JSON.parse(out); } catch { fail(new CompletionError(`Claude ended without an answer (exit code ${code}).`)); return; }
      if (r.is_error) { fail(new CompletionError(`Claude couldn't answer: ${String(r.result ?? '').slice(0, 300)}`)); return; }
      const u = r.usage ?? {};
      const usage = { input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0 };
      const model = Object.keys(r.modelUsage ?? {})[0] ?? 'claude';
      if (!structured) { const text = typeof r.result === 'string' ? r.result : ''; onText?.(text); done({ text, toolCalls: [], usage, model, stop: 'end' }); return; }
      const so = r.structured_output;
      if (req.json && !tools.length) { done({ text: JSON.stringify(so ?? {}), toolCalls: [], usage, model, stop: 'end' }); return; }
      const o = (so ?? {}) as { reply?: unknown; tool_calls?: unknown };
      const calls = (Array.isArray(o.tool_calls) ? o.tool_calls : [])
        .filter((c): c is { name: string; arguments?: unknown } => !!c && typeof c === 'object' && typeof (c as { name?: unknown }).name === 'string' && tools.some((t) => t.name === (c as { name: string }).name))
        .map((c) => ({ id: newId(), name: c.name, arguments: c.arguments && typeof c.arguments === 'object' ? (c.arguments as Record<string, unknown>) : {} }));
      done({ text: typeof o.reply === 'string' ? o.reply : '', toolCalls: calls, usage, model, stop: calls.length ? 'tool_calls' : 'end' });
    });
    child.stdin.end(transcript(req.turns));
  });
}

export const defaultEngine = (workDir: string): Engine => ({ claudeBin: claudePath(), workDir });
