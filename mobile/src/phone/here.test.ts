import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aim, isAgain, pick } from './here.ts';

const isApp = (name: string) => ['linkedin', 'whatsapp', 'youtube'].includes(name.trim().toLowerCase());
const over = (s: string) => aim(s, true, isApp);
const inUltron = (s: string) => aim(s, false, isApp);

test('what is on the screen is told from an app', () => {
  for (const s of ['open messages in LinkedIn', 'Open messages in linkedin', 'Ultron, open the messages in the LinkedIn app please']) assert.deepEqual([over(s)?.app.toLowerCase(), over(s)?.thing], ['linkedin', 'messages'], s);
  for (const at of [over, inUltron]) {
    assert.deepEqual(at('Open messages in my current screen'), { app: '', thing: 'messages' });
    assert.deepEqual(at('Open meera Verma profile from my current screen'), { app: '', thing: 'meera Verma profile' });
  }
  assert.deepEqual(over("open Meera Verma's profile"), { app: '', thing: "Meera Verma's profile" });
  assert.deepEqual(over('tap on Jobs'), { app: '', thing: 'Jobs' });
  // More than one tap: the AI model does it, but from this screen.
  for (const s of ['like this post', 'open Asha and say hello', 'what is this post about', 'reply to this message', 'open it']) assert.deepEqual(over(s), { app: '', thing: '' }, s);
});

test('everything else is not about a screen', () => {
  for (const s of ['who won the match yesterday', 'set an alarm for 7', 'send a message to Ravi', 'what is the capital of France', 'tell me a joke']) assert.equal(over(s), null, s);
  for (const s of ["open Meera Verma's profile", 'open chrome on my pc', 'open notepad', 'who is the king in England']) assert.equal(inUltron(s), null, s);
});

test('trying again', () => {
  for (const s of ['Still not opened', 'try again', "it didn't work", 'not opened', 'do it again', 'It is still not open', 'again']) assert.ok(isAgain(s), s);
  for (const s of ['do not open it', 'try the red one', 'open LinkedIn again and post', 'not now']) assert.ok(!isAgain(s), s);
});

// Shaped like LinkedIn's home page.
const FEED = [
  '[0] button "Your profile"', '[1] field "Search": empty', '[2] button "Create a post"', '[3] button "Messaging, 2 new notifications"',
  '[4] button "Dismiss post by Meera Verma"', '[5] button "Open options for post by Meera Verma"', '[6] button "Meera Verma, Verified, 2nd, Product Designer, 1h"',
  'Can you find 411 among all these numbers?', '[7] button "Like"', '[8] button "Home"', '[9] button "Jobs"', '[10] button "Northwind Building Systems, 65,421 followers"',
];
test('the right thing on the screen is pressed, and nothing when it is not plain', () => {
  assert.deepEqual(pick(FEED, 'meera Verma profile'), { number: 6, name: 'Meera Verma' });
  assert.deepEqual(pick(FEED, "Meera Verma's profile"), { number: 6, name: 'Meera Verma' });
  assert.equal(pick(FEED, 'messages')?.number, 3);
  assert.equal(pick(FEED, 'jobs')?.number, 9);
  assert.equal(pick(FEED, 'Northwind Building Systems')?.number, 10);
  assert.equal(pick(['[2] button "Meera Verma, Developer"', '[3] button "View Meera Verma’s profile"'], 'Meera Verma profile')?.number, 3);
  for (const s of ['Asha Rao', 'Verma', 'settings', 'post', '']) assert.equal(pick(FEED, s), null, s);
  assert.equal(pick(['[4] button "Dismiss post by Meera Verma"', 'Meera Verma'], 'Meera Verma'), null);
});
