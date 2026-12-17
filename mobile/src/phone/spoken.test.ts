import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCommand } from './commands.ts';
import { aloud, onlyName, whileLocked, yesNo } from './spoken.ts';

test('a spoken answer counts only when it is plain, and no wins', () => {
  for (const s of ['yes', 'Yes please', 'ok', 'go ahead', 'send it', 'haan', 'हाँ', 'ठीक है']) assert.equal(yesNo(s), true, s);
  for (const s of ['no', 'No, cancel', "don't", "yes no wait", 'do not send it', 'nahi', 'नहीं', 'stop']) assert.equal(yesNo(s), false, s);
  for (const s of ['always', 'yes always', 'हमेशा']) assert.equal(yesNo(s), 'always', s);
  // A video in the background, or something else altogether.
  for (const s of ['', 'maybe', 'what is this', 'yes and then he went to the market to buy some fruit', 'yesterday']) assert.equal(yesNo(s), null, s);
});

test('questions are short aloud, and what cannot be undone needs a tap', () => {
  assert.equal(aloud({ title: 'Let Ultron use LinkedIn?', lines: ['For: “open messages”', 'It reads what is on the screen there.'], yes: 'This time', always: 'Always', app: 'com.linkedin.android' }), 'Let Ultron use LinkedIn? Say yes, always, or no.');
  assert.equal(aloud({ title: 'Tap “Send” in Chat?', lines: ['On the screen: Asha', 'Message: I am late'], yes: 'Tap it' }), 'Tap “Send” in Chat? Message: I am late. Say yes or no.');
  assert.match(aloud({ title: 'Tap “Delete” in Chat?', lines: [], yes: 'Tap it', danger: true }), /tap your answer/);
});

test('a locked phone only does what its lock screen offers', () => {
  for (const s of ['what is my battery', 'pause the music', 'turn on the flashlight']) assert.equal(whileLocked(parseCommand(s)), true, s);
  for (const s of ['turn off wifi', 'call mum', 'open whatsapp', 'read my messages', 'what is on my calendar today', 'who is the president']) assert.equal(whileLocked(parseCommand(s)), false, s);
});

test('its name alone is not a request', () => {
  for (const s of ['Hey Ultron', 'ultron', 'hey ultron!', 'hey', '']) assert.equal(onlyName(s), true, s);
  for (const s of ['hey ultron open youtube', 'open youtube', 'यूट्यूब खोलो', 'ultron who are you']) assert.equal(onlyName(s), false, s);
});
