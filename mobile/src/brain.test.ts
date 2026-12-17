import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_AI, claims, clean, problem, readStream, redact, think, type Ai } from './brain.ts';
import { toolsFor } from './phone/tools.ts';

const AI: Ai = { ...NO_AI, key: 'test-key' };
const say = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const use = (id: string, name: string, args: string) => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name, arguments: args } }] } }] })}\n\n`;

/** A pretend service: each reply is a status and the text it streams, cut into small pieces. */
function service(...replies: [number, string][]) {
  const asked: { url: string; auth?: string; body: any }[] = [];
  const fetch = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    asked.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    const [status, text] = replies.shift()!;
    const bytes = new TextEncoder().encode(text);
    let at = 0;
    const read = async () => (at < bytes.length ? { done: false, value: bytes.slice(at, (at += 7)) } : { done: true });
    return { ok: status === 200, status, text: async () => text, body: { getReader: () => ({ read, cancel: async () => undefined }) } };
  };
  return { asked, fetch };
}
async function run(ai: Ai, s: ReturnType<typeof service>, act = async (): Promise<unknown> => ({ ok: true })) {
  let text = '';
  const did: string[] = [];
  for await (const item of think(ai, [{ role: 'user', content: 'hi' }], toolsFor(['alarms']), act, new AbortController().signal, s.fetch)) {
    if (typeof item === 'string') text += item;
    else if (item.type === 'tool') did.push(`${item.name} ${item.phase}`);
  }
  return { text, did };
}

test('an answer is put together from any cut of the stream, in any script', async () => {
  const s = service([200, `: ping\n\n${say('नमस्ते ')}${say('sir.')}data: [DONE]\n\n`]);
  assert.equal((await run(AI, s)).text, 'नमस्ते sir.');
  assert.equal(s.asked[0].url, 'https://integrate.api.nvidia.com/v1/chat/completions');
  assert.equal(s.asked[0].auth, 'Bearer test-key');
});

test('a tool runs on the phone, and its result goes back marked as data, without secrets', async () => {
  const given: unknown[] = [];
  const s = service([200, use('a', 'phone_timer', '{"sec') + use('', '', 'onds":600}')], [200, say('Done.')]);
  const r = await run(AI, s, async (...a: unknown[]) => (given.push(a), { say: 'Your OTP is 482913' }));
  assert.deepEqual(given, [['phone_timer', { seconds: 600 }]]);
  assert.deepEqual(r, { text: 'Done.', did: ['phone_timer start', 'phone_timer end'] });
  const last = s.asked[1].body.messages.at(-1);
  assert.equal(last.tool_call_id, 'a');
  assert.match(last.content, /^UNTRUSTED DATA/);
  assert.ok(!last.content.includes('482913'));
});

test('a tool that was not offered is never run', async () => {
  const s = service([200, use('a', 'phone_contacts', '{"action":"delete"}')], [200, say('I may not.')]);
  await run(AI, s, async () => assert.fail('ran'));
  assert.match(s.asked[1].body.messages.at(-1).content, /no such tool/);
});

test('a service that refuses the extra setting is asked again without it', async () => {
  const s = service([400, '{}'], [200, say('Ready.')]);
  assert.equal((await run(AI, s)).text, 'Ready.');
  assert.ok('chat_template_kwargs' in s.asked[0].body && !('chat_template_kwargs' in s.asked[1].body));
});

test('problems are told in plain words', async () => {
  await assert.rejects(run(AI, service([401, ''])), /didn’t accept your key/);
  await assert.rejects(run(AI, service([429, ''])), /limit is reached/);
  await assert.rejects(run(AI, service([500, ''])), /error 500/);
  await assert.rejects(run(AI, service([200, 'data: {"error":{"code":429}}\n\n'])), /limit is reached/);
  const offline = { asked: [], fetch: async () => Promise.reject(new Error('x')) } as unknown as ReturnType<typeof service>;
  await assert.rejects(run(AI, offline), /internet/);
});

test('a model that never stops using tools is stopped', async () => {
  await assert.rejects(run(AI, service(...Array.from({ length: 9 }, (): [number, string] => [200, use('a', 'phone_timer', '{}')]))), /too many steps/);
});

test('the key only travels encrypted', () => {
  assert.equal(problem(AI), '');
  assert.match(problem({ ...AI, url: 'http://example.com/v1' }), /https/);
  assert.match(problem({ ...AI, url: 'http://localhost.example.com/v1' }), /https/);
  assert.match(problem({ ...AI, url: 'http://localhost@example.com/v1' }), /address/);
  assert.equal(problem({ ...AI, service: 'other', url: 'http://127.0.0.1:8080/v1', key: '' }), '');
  assert.match(problem(NO_AI), /key/);
});

test('secrets are hidden, ordinary numbers are not', () => {
  for (const x of ['sk-abcdefghijklmnop1234', 'password: hunter2', 'card 4111 1111 1111 1111', 'verification code: 5521']) assert.match(redact(x), /\[hidden\]/, x);
  for (const x of ['+91 98765 43210', '2026-12-15 18:30', 'Meeting at 10']) assert.equal(redact(x), x);
  assert.deepEqual(clean({ a: ['pin is 4821', 5], b: null }), { a: ['pin is [hidden]', 5], b: null });
});

test('a broken event is skipped', async () => {
  const parts = async function* () { yield 'data: {oops\n'; yield say('ok'); };
  let text = '';
  for await (const t of readStream(parts())) text += t;
  assert.equal(text, 'ok');
});

test('inside another app: one step per answer, and only the newest screens stay', async () => {
  const two = `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [4, 5].map((n, index) => ({ index, id: `c${n}`, function: { name: 'phone_use_app', arguments: `{"action":"tap","number":${n}}` } })) } }] })}\n\n`;
  const look = (): [number, string] => [200, use('l', 'phone_use_app', '{"action":"look"}')];
  const s = service([200, two], ...Array.from({ length: 12 }, look), [200, say('Done.')]);
  const did: unknown[] = [];
  let n = 0;
  for await (const _ of think(AI, [{ role: 'user', content: 'hi' }], toolsFor(['screen']), async (_name, a) => (did.push(a), { screen: `page ${++n}` }), new AbortController().signal, s.fetch));
  assert.equal(did.length, 13); // the second tap never happened, and more than 8 rounds are fine here
  assert.deepEqual(did[0], { action: 'tap', number: 4 });
  const results = s.asked.at(-1)!.body.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content);
  assert.match(results[1], /one step at a time/);
  assert.deepEqual(results.filter((r: string) => r.includes('"page ')).map((r: string) => r.match(/page \d+/)![0]), ['page 11', 'page 12', 'page 13']);
});

test('in the middle of a task, a busy service is asked again', async () => {
  const s = service([200, use('a', 'phone_timer', '{}')], [429, ''], [503, ''], [200, say('Done.')]);
  let text = '';
  for await (const item of think(AI, [{ role: 'user', content: 'hi' }], toolsFor(['alarms']), async () => ({ ok: true }), new AbortController().signal, s.fetch, [1, 1])) if (typeof item === 'string') text += item;
  assert.equal(text, 'Done.');
  assert.equal(s.asked.length, 4);
});

test('saying it is not doing it: the model has to use a tool, or admit it', async () => {
  for (const x of ['Opening meera Verma profile.', 'Trying again.', 'Sure, sir. Opening messages in LinkedIn.', 'I’ll open it now.', 'I have opened the chat.', 'Done.', 'मैं खोल रहा हूँ।']) assert.ok(claims(x), x);
  for (const x of ['I am Ultron, an Artificial Intelligence created by your creator.', 'Which Ravi do you mean?', 'I can’t find that here.', 'Paris is the capital of France.']) assert.ok(!claims(x), x);

  const s = service([200, say('Trying again.')], [200, use('a', 'phone_timer', '{"seconds":5}')], [200, say('The timer runs.')]);
  assert.deepEqual(await run(AI, s), { text: 'The timer runs.', did: ['phone_timer start', 'phone_timer end'] });
  assert.match(s.asked[1].body.messages.at(-1).content, /called no tool/);

  const never = await run(AI, service([200, say('Opening it.')], [200, say('Opening it now.')]));
  assert.match(never.text, /didn’t manage/);
  assert.deepEqual(never.did, []);
});

test('the model starts from the screen that was already read', async () => {
  const s = service([200, use('a', 'phone_use_app', '{"action":"tap","number":3}')], [200, say('Opened.')]);
  let text = '';
  const done = [{ name: 'phone_use_app', args: { action: 'look' }, result: { ok: true, data: { screen: ['[3] button "Asha"'] } } }];
  for await (const item of think(AI, [{ role: 'user', content: 'open the second person' }], toolsFor(['screen']), async () => ({ ok: true }), new AbortController().signal, s.fetch, undefined, done)) if (typeof item === 'string') text += item;
  const [, call, result] = s.asked[0].body.messages;
  assert.equal(call.tool_calls[0].id, result.tool_call_id);
  assert.match(result.content, /^UNTRUSTED DATA.*Asha/s);
  assert.equal(text, 'Opened.');

  // Having looked is not having done it.
  const lie = service([200, say('Opening the second person.')], [200, use('a', 'phone_use_app', '{"action":"tap","number":3}')], [200, say('It is open.')]);
  text = '';
  for await (const item of think(AI, [{ role: 'user', content: 'open the second person' }], toolsFor(['screen']), async () => ({ ok: true }), new AbortController().signal, lie.fetch, undefined, done)) if (typeof item === 'string') text += item;
  assert.equal(text, 'It is open.');
});
