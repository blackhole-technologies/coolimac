// Ported on 28 November 2026 from the owner's BitTube (apps/bridge/src/openai.ts), where it is tested.
import type { Answer, Completion, Image, Turn } from "./complete.ts";

/** OpenAI's Chat Completions format: POST /v1/chat/completions. */

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A data: URL as an image; an http URL can't be fetched here, so it is named in the text instead. */
function imageOf(url: string): Image | null {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  return m ? { mediaType: m[1]!, data: m[2]! } : null;
}

function contentOf(content: unknown): { text: string; images: Image[] } {
  if (typeof content === "string") return { text: content, images: [] };
  const texts: string[] = [];
  const images: Image[] = [];
  for (const part of Array.isArray(content) ? content : []) {
    if (!isObj(part)) continue;
    if (part.type === "text") texts.push(str(part.text));
    else if (part.type === "image_url") {
      const url = str(isObj(part.image_url) ? part.image_url.url : part.image_url);
      const img = imageOf(url);
      if (img) images.push(img);
      else texts.push(`[image at ${url}]`);
    }
  }
  return { text: texts.join("\n"), images };
}

const args = (raw: unknown): Json => {
  if (isObj(raw)) return raw;
  try {
    const v = JSON.parse(str(raw)) as unknown;
    return isObj(v) ? v : {};
  } catch {
    return {};
  }
};

export function readRequest(body: Json): { completion: Completion; stream: boolean; usageInStream: boolean } {
  const system: string[] = [];
  const turns: Turn[] = [];
  for (const m of Array.isArray(body.messages) ? body.messages : []) {
    if (!isObj(m)) continue;
    const { text, images } = contentOf(m.content);
    if (m.role === "system" || m.role === "developer") system.push(text);
    else if (m.role === "tool" || m.role === "function") turns.push({ role: "tool", text, toolCallId: str(m.tool_call_id), toolName: str(m.name) });
    else if (m.role === "assistant") {
      const calls = Array.isArray(m.tool_calls) ? m.tool_calls.filter(isObj) : [];
      const legacy = isObj(m.function_call) ? [{ id: "", function: m.function_call }] : [];
      turns.push({
        role: "assistant", text,
        toolCalls: [...calls, ...legacy].map((c) => {
          const fn = isObj(c.function) ? c.function : {};
          return { id: str(c.id), name: str(fn.name), arguments: args(fn.arguments) };
        }),
      });
    } else turns.push({ role: "user", text, images });
  }
  const toolList = Array.isArray(body.tools) ? body.tools : Array.isArray(body.functions) ? body.functions.map((f) => ({ type: "function", function: f })) : [];
  const tools = toolList.filter(isObj).map((t) => (isObj(t.function) ? t.function : {})).filter((f) => str(f.name))
    .map((f) => ({ name: str(f.name), description: str(f.description), parameters: isObj(f.parameters) ? f.parameters : { type: "object" } }));
  const choice = body.tool_choice ?? body.function_call;
  const toolChoice: Completion["toolChoice"] = choice === "none" || choice === "required" || choice === "auto" ? choice
    : isObj(choice) ? { name: str(isObj(choice.function) ? choice.function.name : choice.name) } : "auto";
  const format = isObj(body.response_format) ? body.response_format : null;
  const json = format?.type === "json_schema" && isObj(format.json_schema) && isObj(format.json_schema.schema) ? format.json_schema.schema
    : format?.type === "json_object" ? { type: "object" } : null;
  return {
    completion: { system: system.join("\n\n"), turns, tools, toolChoice, json, model: str(body.model) },
    stream: body.stream === true,
    usageInStream: isObj(body.stream_options) && body.stream_options.include_usage === true,
  };
}

const usageOf = (a: Answer) => ({ prompt_tokens: a.usage.input, completion_tokens: a.usage.output, total_tokens: a.usage.input + a.usage.output });
const callsOf = (a: Answer) => a.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments) } }));
const finish = (a: Answer) => (a.stop === "tool_calls" ? "tool_calls" : "stop");

export function response(id: string, a: Answer, asked: string) {
  return {
    id, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: asked || a.model,
    choices: [{
      index: 0,
      message: { role: "assistant", content: a.toolCalls.length && !a.text ? null : a.text, ...(a.toolCalls.length ? { tool_calls: callsOf(a) } : {}) },
      finish_reason: finish(a),
    }],
    usage: usageOf(a),
  };
}

/** The chunks of a streamed reply, in order: the role, the text as it came, the calls, the end, then usage when asked. */
export function chunk(id: string, model: string, delta: Json, finishReason: string | null = null, usage?: Json) {
  return {
    id, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model,
    choices: usage ? [] : [{ index: 0, delta, finish_reason: finishReason }],
    ...(usage ? { usage } : {}),
  };
}

export function closingChunks(id: string, a: Answer, asked: string, streamedText: boolean, usageInStream: boolean) {
  const model = asked || a.model;
  return [
    ...(!streamedText && a.text ? [chunk(id, model, { content: a.text })] : []),
    ...(a.toolCalls.length ? [chunk(id, model, { tool_calls: callsOf(a).map((c, index) => ({ index, ...c })) })] : []),
    chunk(id, model, {}, finish(a)),
    ...(usageInStream ? [chunk(id, model, {}, null, usageOf(a))] : []),
  ];
}

export const error = (message: string, type = "server_error") => ({ error: { message, type, code: null } });
