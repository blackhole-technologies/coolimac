// The bridge (src/bridge/): a repository the person has let use their Claude is given this in place of an OpenAI
// or Anthropic key. Claude is never really asked here: a stand-in answers. What is checked: both APIs answer, the
// token is required, web pages are refused, the request limit holds, and a sealed program reaches its own bridge.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bridgeEnv, startBridge, type Bridge } from '../src/bridge/index.ts';

const work = mkdtempSync(join(tmpdir(), 'coolimac-bridge-'));
const fake = join(work, 'fake-claude');
const seen = join(work, 'seen.json');
writeFileSync(fake, `#!${process.execPath}
const fs = require('fs'); let p = '';
process.stdin.on('data', (d) => p += d).on('end', () => {
  const args = process.argv.slice(2);
  fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, prompt: p }));
  const schema = args.includes('--json-schema');
  console.log(JSON.stringify(schema ? { is_error: false, structured_output: { reply: '', tool_calls: [{ name: 'get_weather', arguments: { city: 'Sydney' } }] }, usage: { input_tokens: 9, output_tokens: 4 } }
    : { is_error: false, result: 'Hello from Claude.', usage: { input_tokens: 7, output_tokens: 3 }, modelUsage: { 'claude-sonnet-5-5': {} } }));
});
`);
chmodSync(fake, 0o755);
const bridges: Bridge[] = [];
after(async () => { for (const b of bridges) await b.close(); });
const open = async (): Promise<Bridge> => { const b = await startBridge(work, { claudeBin: fake, workDir: join(work, 'asking') }); bridges.push(b); return b; };
const post = (b: Bridge, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`http://127.0.0.1:${b.port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${b.token}`, ...headers }, body: JSON.stringify(body) });

test('it answers an OpenAI chat completion and an Anthropic message, with nothing Claude could act with', async () => {
  const b = await open();
  const o = await (await post(b, '/v1/chat/completions', { model: 'gpt-4o', messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Say hello.' }] })).json() as { choices: Array<{ message: { content: string } }> };
  assert.equal(o.choices[0]!.message.content, 'Hello from Claude.');
  const { args, prompt } = JSON.parse(readFileSync(seen, 'utf8')) as { args: string[]; prompt: string };
  assert.equal(args[args.indexOf('--tools') + 1], '');
  for (const f of ['--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands']) assert.ok(args.includes(f), f);
  assert.match(args[args.indexOf('--system-prompt') + 1]!, /^Be brief\./);
  assert.match(prompt, /<user>\nSay hello\.\n<\/user>/);
  const a = await (await post(b, '/v1/messages', { model: 'claude-3-5-sonnet', max_tokens: 50, messages: [{ role: 'user', content: 'Say hello.' }] }, { authorization: '', 'x-api-key': b.token })).json() as { content: Array<{ text: string }> };
  assert.equal(a.content[0]!.text, 'Hello from Claude.');
  assert.equal(JSON.parse(readFileSync(seen, 'utf8')).args.includes('sonnet'), true, 'an older Claude name is answered by the current one of its family');
});

test('it streams, and gives functions the repository offers back as calls', async () => {
  const b = await open();
  const s = await (await post(b, '/v1/chat/completions', { stream: true, messages: [{ role: 'user', content: 'Hi' }] })).text();
  assert.match(s, /"content":"Hello from Claude\."/);
  assert.match(s, /data: \[DONE\]/);
  const t = await (await post(b, '/v1/chat/completions', { messages: [{ role: 'user', content: 'Weather?' }], tools: [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object' } } }] })).json() as { choices: Array<{ finish_reason: string; message: { tool_calls: Array<{ function: { name: string; arguments: string } }> } }> };
  assert.equal(t.choices[0]!.finish_reason, 'tool_calls');
  assert.deepEqual(JSON.parse(t.choices[0]!.message.tool_calls[0]!.function.arguments), { city: 'Sydney' });
});

test('it refuses a wrong token, a web page, and requests past the limit', async () => {
  process.env.COOLIMAC_BRIDGE_REQUESTS = '2';
  try {
    const b = await open();
    assert.equal((await post(b, '/v1/chat/completions', { messages: [] }, { authorization: 'Bearer sk-someone-else' })).status, 401);
    assert.equal((await post(b, '/v1/chat/completions', { messages: [] }, { origin: 'http://127.0.0.1:5173' })).status, 403);
    assert.equal((await post(b, '/v1/chat/completions', { messages: [{ role: 'user', content: 'a' }] })).status, 200);
    assert.equal((await post(b, '/v1/chat/completions', { messages: [{ role: 'user', content: 'b' }] })).status, 200);
    const over = await post(b, '/v1/chat/completions', { messages: [{ role: 'user', content: 'c' }] });
    assert.equal(over.status, 429);
    assert.match(((await over.json()) as { error: { message: string } }).error.message, /used the 2 requests to your Claude it may make in one run/);
    assert.equal(b.asked(), 2);
  } finally { delete process.env.COOLIMAC_BRIDGE_REQUESTS; }
});

test('what a repository is told points the usual libraries at its bridge', () => {
  const env = bridgeEnv({ port: 4321, token: 'sk-coolimac-x' });
  assert.deepEqual([env.OPENAI_API_KEY, env.ANTHROPIC_API_KEY, env.OPENAI_BASE_URL, env.ANTHROPIC_BASE_URL], ['sk-coolimac-x', 'sk-coolimac-x', 'http://127.0.0.1:4321/v1', 'http://127.0.0.1:4321']);
});
