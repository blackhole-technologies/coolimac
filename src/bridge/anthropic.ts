// Ported on 28 November 2026 from the owner's BitTube (apps/bridge/src/anthropic.ts), where it is tested.
import type { Answer, Completion, Image, ToolCall, Turn } from "./complete.ts";

/** Anthropic's Messages format: POST /v1/messages. */

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

const textOf = (content: unknown): string =>
  typeof content === "string" ? content
    : (Array.isArray(content) ? content : []).filter(isObj).map((b) => (b.type === "text" ? str(b.text) : "")).filter(Boolean).join("\n");

export function readRequest(body: Json): { completion: Completion; stream: boolean } {
  const turns: Turn[] = [];
  for (const m of Array.isArray(body.messages) ? body.messages : []) {
    if (!isObj(m)) continue;
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : (Array.isArray(m.content) ? m.content : []).filter(isObj);
    const texts: string[] = [];
    const images: Image[] = [];
    const calls: ToolCall[] = [];
    for (const b of blocks) {
      if (b.type === "text") texts.push(str(b.text));
      else if (b.type === "image" && isObj(b.source) && b.source.type === "base64") images.push({ mediaType: str(b.source.media_type), data: str(b.source.data) });
      else if (b.type === "image" && isObj(b.source)) texts.push(`[image at ${str(b.source.url)}]`);
      else if (b.type === "tool_use") calls.push({ id: str(b.id), name: str(b.name), arguments: isObj(b.input) ? b.input : {} });
      else if (b.type === "tool_result") {
        turns.push({ role: "tool", text: `${b.is_error ? "(error) " : ""}${textOf(b.content)}`, toolCallId: str(b.tool_use_id) });
      }
    }
    if (m.role === "assistant") turns.push({ role: "assistant", text: texts.join("\n"), toolCalls: calls });
    else if (texts.length || images.length) turns.push({ role: "user", text: texts.join("\n"), images });
  }
  const tools = (Array.isArray(body.tools) ? body.tools : []).filter(isObj).filter((t) => str(t.name) && !str(t.type).match(/^(bash|text_editor|web_search|computer)/))
    .map((t) => ({ name: str(t.name), description: str(t.description), parameters: isObj(t.input_schema) ? t.input_schema : { type: "object" } }));
  const tc = isObj(body.tool_choice) ? body.tool_choice : null;
  const toolChoice: Completion["toolChoice"] = tc?.type === "any" ? "required" : tc?.type === "none" ? "none" : tc?.type === "tool" ? { name: str(tc.name) } : "auto";
  return { completion: { system: textOf(body.system), turns, tools, toolChoice, json: null, model: str(body.model) }, stream: body.stream === true };
}

const toolId = (id: string) => id.replace(/^call_/, "toolu_");

function contentOf(a: Answer) {
  return [
    ...(a.text ? [{ type: "text", text: a.text }] : []),
    ...a.toolCalls.map((c) => ({ type: "tool_use", id: toolId(c.id), name: c.name, input: c.arguments })),
  ];
}

export function response(id: string, a: Answer, asked: string) {
  return {
    id, type: "message", role: "assistant", model: asked || a.model,
    content: contentOf(a),
    stop_reason: a.stop === "tool_calls" ? "tool_use" : "end_turn", stop_sequence: null,
    usage: { input_tokens: a.usage.input, output_tokens: a.usage.output },
  };
}

export type Sse = { event: string; data: Json };

export const opening = (id: string, model: string): Sse[] => [
  { event: "message_start", data: { type: "message_start", message: { id, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } } },
];

export const textStart = (): Sse => ({ event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } });
export const textDelta = (text: string): Sse => ({ event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
const blockStop = (index: number): Sse => ({ event: "content_block_stop", data: { type: "content_block_stop", index } });

/** The events after the text streamed so far: the rest of the text, each function call, and the end with usage. */
export function closing(a: Answer, streamedText: boolean): Sse[] {
  const events: Sse[] = [];
  let index = 0;
  if (a.text || streamedText) {
    if (!streamedText) events.push(textStart(), textDelta(a.text));
    events.push(blockStop(index++));
  }
  for (const c of a.toolCalls) {
    events.push(
      { event: "content_block_start", data: { type: "content_block_start", index, content_block: { type: "tool_use", id: toolId(c.id), name: c.name, input: {} } } },
      { event: "content_block_delta", data: { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(c.arguments) } } },
      blockStop(index++),
    );
  }
  events.push(
    { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: a.stop === "tool_calls" ? "tool_use" : "end_turn", stop_sequence: null }, usage: { input_tokens: a.usage.input, output_tokens: a.usage.output } } },
    { event: "message_stop", data: { type: "message_stop" } },
  );
  return events;
}

export const error = (message: string, type = "api_error") => ({ type: "error", error: { type, message } });
