import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newOrbInputs, resolveOrbState } from './orbStates.ts';
import { cleanForSpeech, speakable, takeSentences, toolLabel } from './text.ts';

test('sentences are taken as they finish', () => {
  assert.deepEqual(takeSentences('It is 24.5 degrees. Take a'), { sentences: ['It is 24.5 degrees.'], rest: 'Take a' });
  assert.deepEqual(takeSentences('नमस्ते। कैसे हैं? ठीक'), { sentences: ['नमस्ते।', 'कैसे हैं?'], rest: 'ठीक' });
});

test('speech clean-up', () => {
  assert.equal(cleanForSpeech('**I am Nemotron**, a large language model trained by NVIDIA.'), 'I am Ultron, an Artificial Intelligence created by my creator.');
  assert.equal(cleanForSpeech('<think>secret'), '');
  assert.equal(cleanForSpeech('See [the docs](http://x.y) and my_file.txt'), 'See the docs and my_file.txt');
  assert.ok(speakable('नमस्ते') && speakable('ok') && !speakable(' ... '));
});

test('tool names read like words', () => {
  assert.equal(toolLabel('phone_web_search'), 'Opening a web search');
  assert.equal(toolLabel('send_email'), 'Send email');
  assert.equal(toolLabel(''), 'Using a tool');
});

test('the orb shows failure first, then work, then rest', () => {
  const i = { ...newOrbInputs(), phase: 'thinking' as const, tools: 1 };
  assert.equal(resolveOrbState(i, 10_000), 'tool');
  assert.equal(resolveOrbState({ ...i, tools: 0, effort: 'hard' }, 10_000), 'hard');
  assert.equal(resolveOrbState({ ...i, errorAt: 9_000 }, 10_000), 'error');
  assert.equal(resolveOrbState({ ...newOrbInputs(), doneAt: 9_000 }, 10_000), 'success');
});
