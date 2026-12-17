import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question } from './run.ts';
import { Screen, confirm, type Answer, type Step } from './screen.ts';

const step = (state: Step['state'], more: Partial<Step> = {}): Step => ({ state, why: '', app: 'a.chat', name: 'Chat', acted: false, ...more });

/** A pretend phone: gives these answers in turn, and writes down what happened. */
function phone(answers: Answer[], ...steps: Step[]) {
  const log: string[] = [];
  const asked: Question[] = [];
  const screen = new Screen(
    {
      start: async () => void log.push('start'),
      step: async (action, number, text, agreed) => {
        log.push(`${action}${number ? ` ${number}` : ''}${text ? ` ${text}` : ''}${agreed ? ' agreed' : ''}`);
        return steps.shift() ?? assert.fail(`no answer for ${action}`);
      },
      always: (app) => app === 'a.trusted',
      waiting: async () => void log.push('wait'),
    },
    async (q) => (asked.push(q), log.push('question'), answers.shift() ?? assert.fail('asked too often')),
    { request: 'tell Asha I am late', service: 'NVIDIA' },
  );
  return { screen, log, asked };
}
const opened = [step('new'), step('ok'), step('ok', { screen: ['[0] button "Send"'] })];

test('an app is used only after a yes that says what for, and where the screen goes', async () => {
  const p = phone([true], ...opened);
  const r = await p.screen.use('open', 0, 'a.chat');
  assert.deepEqual(p.log, ['start', 'open a.chat', 'question', 'allow a.chat', 'open a.chat']);
  assert.equal(p.asked[0].title, 'Let Ultron use Chat?');
  assert.match(p.asked[0].lines.join(' '), /tell Asha I am late.*NVIDIA/);
  assert.deepEqual(r.data, { app: 'Chat', screen: ['[0] button "Send"'] });
});

test('a no ends the task, whatever the AI model tries next', async () => {
  const p = phone([false], step('new'));
  assert.equal((await p.screen.use('open', 0, 'a.chat')).ok, false);
  const before = p.log.length;
  for (const a of ['open', 'tap', 'look'] as const) assert.equal((await p.screen.use(a, 1, 'a.chat')).ok, false);
  assert.equal(p.log.length, before);
});

test('sending waits for a yes, and is then pressed once', async () => {
  const p = phone([true, true], ...opened, step('ask', { what: 'tap', button: 'Send', about: ['On the screen: Asha', 'Message: I am late'] }), step('ok', { acted: true, screen: [] }));
  await p.screen.use('open', 0, 'a.chat');
  p.log.length = 0;
  assert.equal((await p.screen.use('tap', 4, '')).ok, true);
  assert.deepEqual(p.log, ['tap 4', 'question', 'tap 4 agreed']);
  assert.deepEqual(p.asked[1], { title: 'Tap “Send” in Chat?', lines: ['On the screen: Asha', 'Message: I am late'], yes: 'Tap it', danger: false });
});

test('a no to sending presses nothing, and ends the task', async () => {
  const p = phone([true, false], ...opened, step('ask', { what: 'tap', button: 'Send' }));
  await p.screen.use('open', 0, 'a.chat');
  p.log.length = 0;
  const r = await p.screen.use('tap', 4, '');
  assert.deepEqual(p.log, ['tap 4', 'question']);
  assert.match(String(r.data), /NOT done/);
});

test('another app that a button opens needs its own yes', async () => {
  const p = phone([true, true], ...opened, step('new', { app: 'b.photos', name: 'Photos', acted: true }), step('ok'), step('ok', { name: 'Photos', screen: ['x'] }));
  await p.screen.use('open', 0, 'a.chat');
  p.log.length = 0;
  assert.equal((await p.screen.use('tap', 2, '')).ok, true);
  assert.deepEqual(p.log, ['tap 2', 'question', 'allow b.photos', 'look']);
});

test('a password, a bank, or the owner coming back ends the task', async () => {
  for (const state of ['never', 'secret', 'back'] as const) {
    const p = phone([true], ...opened, step(state, { why: 'That part is yours.', acted: true }));
    await p.screen.use('open', 0, 'a.chat');
    const r = await p.screen.use('tap', 1, '');
    assert.equal(r.ok, false);
    assert.match(String(r.data), /last step was done.*over/);
    assert.equal((await p.screen.use('tap', 1, '')).data, 'The task is over. Do nothing more; tell the user.');
  }
});

test('the owner going to the home screen ends the task', async () => {
  const p = phone([true], ...opened, step('home', { why: 'Home.' }));
  await p.screen.use('open', 0, 'a.chat');
  const r = await p.screen.use('look', 0, '');
  assert.match(r.say, /home screen, so I stopped/);
  assert.equal((await p.screen.use('open', 0, 'a.chat')).ok, false);
});

test('going back until the home screen is not the end', async () => {
  const p = phone([true], ...opened, step('home', { why: 'Home.', acted: true }), step('home', { why: 'Home.' }), step('ok'));
  await p.screen.use('open', 0, 'a.chat');
  assert.match((await p.screen.use('back', 0, '')).say, /That was done/);
  assert.equal((await p.screen.use('look', 0, '')).say, 'Home.');
  assert.equal((await p.screen.use('open', 0, 'a.chat')).ok, true);
});

test('a small problem is told, and the task goes on', async () => {
  const p = phone([true], ...opened, step('changed', { why: 'Look again.' }), step('ok', { screen: [] }));
  await p.screen.use('open', 0, 'a.chat');
  assert.equal((await p.screen.use('tap', 1, '')).say, 'Look again.');
  assert.equal((await p.screen.use('look', 0, '')).ok, true);
});

test('nothing is pressed before an app was opened', async () => {
  const p = phone([]);
  assert.equal((await p.screen.use('tap', 1, '')).ok, false);
  assert.deepEqual(p.log, []);
});

test('the questions come from the screen', () => {
  assert.equal(confirm(step('ask', { what: 'tap', button: 'OK', about: ['On the screen: Delete this note?'] })).danger, true);
  assert.deepEqual(confirm(step('ask', { what: 'replace', now: 'Milk', new: 'Eggs' })).lines, ['Now: Milk', 'New: Eggs']);
  assert.match(confirm(step('ask', { what: 'tap', button: '', why: 'No name.' })).title, /without a name/);
});

test('an app the owner always allows is not asked about, but sending in it still is', async () => {
  const p = phone([true], step('new', { app: 'a.trusted' }), step('ok'), step('ok', { screen: [] }), step('ask', { what: 'tap', button: 'Send' }), step('ok', { acted: true }));
  assert.equal((await p.screen.use('open', 0, 'a.trusted')).ok, true);
  assert.equal(p.asked.length, 0);
  await p.screen.use('tap', 1, '');
  assert.equal(p.asked.length, 1);
});

test('it can start with the app in front, but not with Ultron itself', async () => {
  const p = phone([true], step('back'), step('new'), step('ok'), step('ok', { screen: ['Hello'] }));
  assert.match((await p.screen.use('look', 0, '')).say, /Open an app first/);
  assert.deepEqual((await p.screen.use('look', 0, '')).data, { app: 'Chat', screen: ['Hello'] });
  assert.deepEqual(p.log, ['start', 'look', 'look', 'question', 'allow a.chat', 'look']);
});

test('doing the same without effect is pointed out', async () => {
  const same = () => step('ok', { screen: [], note: 'Nothing changed on the screen.' });
  const p = phone([true], ...opened, same(), same(), same());
  await p.screen.use('open', 0, 'a.chat');
  const notes = [];
  for (let i = 0; i < 3; i++) notes.push((await p.screen.use('tap', 1, '')).data as { note: string });
  assert.doesNotMatch(notes[1].note, /try something else/);
  assert.match(notes[2].note, /try something else/);
});

test('a switch says what it will become', () => {
  const q = confirm(step('ask', { what: 'tap', button: 'Dark theme', on: false }));
  assert.equal(q.title, 'Change “Dark theme” in Chat?');
  assert.equal(q.yes, 'Switch it on');
});

test('a question of Android itself is left to the owner, and then the task goes on', async () => {
  const p = phone([true], ...opened, step('wait', { acted: true }), step('wait'), step('ok', { screen: ['Map'] }));
  await p.screen.use('open', 0, 'a.chat');
  p.log.length = 0;
  assert.deepEqual((await p.screen.use('tap', 1, '')).data, { app: 'Chat', screen: ['Map'] });
  assert.deepEqual(p.log, ['tap 1', 'wait', 'look', 'wait', 'look']);
});
