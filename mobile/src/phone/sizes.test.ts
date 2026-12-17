import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App, BuiltIn, Done, Found, Kind, Overview, Use } from './care.ts';
import { advice, ago, choosable, cleared, matchApp, ofKind, picked, plain, reason, setup, shelf, size, slowing, lasting, sortApps, undoable, used, verdict, without } from './sizes.ts';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const f = (id: number, kinds: Kind[], bytes = 1, group = 0, keep = false): Found => ({ id, name: `${id}`, folder: '', uri: '', size: bytes, modified: 0, kinds, group, keep });
const app = (name: string, more: Partial<App> = {}): App => ({ id: name, name, system: false, opens: true, size: 1, cache: 0, lastUsed: NOW, installedAt: NOW - 900 * DAY, ...more });

test('sizes and ages read naturally', () => {
  assert.deepEqual([0, 999, 1000, 1_500_000, 9_960_000, 999_600_000, 12_300_000_000, -5].map(size), ['0 B', '999 B', '1 KB', '1.5 MB', '10 MB', '1 GB', '12 GB', '0 B']);
  assert.deepEqual([0, 1, 59, 90, 800].map((d) => ago(NOW - d * DAY, NOW)), ['today', 'yesterday', '59 days ago', '3 months ago', '2 years ago']);
});

test('errors are shown without their wrapping', () => {
  assert.equal(reason(new Error("Call to function 'PhoneCare.scan' has been rejected.\n→ Caused by: Stopped.")), 'Stopped.');
  assert.equal(reason(new Error('Plain')), 'Plain');
});

test('only junk is ticked for the owner, and the copy that stays can’t be', () => {
  const all = [f(1, ['junk']), f(2, ['large'], 9), f(3, ['duplicate'], 5, 1, true), f(4, ['duplicate', 'large'], 5, 1)];
  assert.deepEqual([...picked(all)], [1]);
  assert.deepEqual(ofKind(all, 'duplicate').map((x) => x.id), [3, 4]);
  assert.deepEqual(choosable(all, 'duplicate').map((x) => x.id), [4]);
  assert.deepEqual(choosable(all, 'large').map((x) => x.id), [2, 4]);
});

test('moving files away updates their copies', () => {
  const trio = [f(1, ['duplicate'], 5, 1, true), f(2, ['duplicate'], 5, 1), f(3, ['duplicate', 'apk'], 5, 1)];
  assert.deepEqual(without(trio, new Set([2])).map((x) => x.id), [1, 3]);
  assert.deepEqual(without(trio, new Set([1, 2])), [{ ...trio[2], kinds: ['apk'], group: 0 }]);
  assert.deepEqual(without(trio, new Set([2, 3])), []); // an only copy is nothing to clear
  assert.deepEqual(without(trio, new Set([1])).map((x) => x.keep), [true, false]); // another one stays instead
});

test('apps are sorted, and built-in or new ones are never called unused', () => {
  const apps = [app('b', { size: 5 }), app('a', { size: null }), app('old', { lastUsed: NOW - 40 * DAY }), app('never', { lastUsed: null }), app('new', { lastUsed: null, installedAt: NOW - DAY }), app('phone', { system: true, lastUsed: null })];
  assert.equal(sortApps(apps, 'size', NOW)[0].name, 'b');
  assert.equal(sortApps(apps, 'size', NOW).at(-1)!.name, 'a');
  assert.deepEqual(sortApps(apps, 'unused', NOW).map((a) => a.name), ['never', 'old']);
  assert.deepEqual(sortApps([app('x', { lastUsed: null })], 'unused', NOW), []); // no readings is not "unused"
});

test('apps are found by what people call them', () => {
  const apps = ['WhatsApp', 'WhatsApp Business', 'Candy Crush Saga', 'Google Maps', 'माय जियो'].map((n) => app(n));
  const names = (q: string) => matchApp(apps, q).map((a) => a.name);
  assert.deepEqual(names('whatsapp'), ['WhatsApp']);
  assert.deepEqual(names('candy crush'), ['Candy Crush Saga']);
  assert.deepEqual(names('the Candy Crush app'), ['Candy Crush Saga']);
  assert.deepEqual(names('maps'), ['Google Maps']);
  assert.deepEqual(names('माय जियो'), ['माय जियो']);
  assert.deepEqual(names('app'), []);
  assert.deepEqual(names('!'), []);
});

test('advice names the biggest problem first', () => {
  const o = { storageTotal: 100e9, storageFree: 50e9, ramLow: false, hot: null } as Overview;
  assert.match(advice(o), /not slowing/);
  assert.match(advice({ ...o, storageFree: 5e9 }), /Only 5 GB is free/);
  assert.match(advice({ ...o, ramLow: true }), /Memory is low/);
  assert.match(advice({ ...o, storageFree: 5e9, hot: true }), /hot/);
});

const fine = { storageTotal: 100e9, storageFree: 50e9, ramTotal: 4e9, ramFree: 1e9, ramLow: false, hot: false, saver: false, upHours: 5 } as Overview;
const use = (name: string, value: number, more: Partial<Use> = {}): Use => ({ id: name.toLowerCase(), name, value, ready: 0, awake: 0, limited: false, stoppable: true, limitable: true, ...more });
const MIN = 60_000;

test('only what is really so slows a phone down', () => {
  assert.deepEqual(slowing(fine), []);
  assert.deepEqual(slowing({ ...fine, hot: null }), []); // not told is no reason
  const bad = { ...fine, hot: true, storageFree: 5e9, ramFree: 2e8, saver: true, upHours: 24 * 45 };
  assert.equal(slowing(bad).length, 5);
  assert.match(slowing(bad).at(-1)!, /45 days/);
  assert.equal(slowing(bad, 'memory').length, 4);
});

test('how long', () => {
  assert.deepEqual([10_000, MIN, 59 * MIN, 60 * MIN, 95 * MIN, 47 * 60 * MIN, 72 * 60 * MIN].map(lasting), ['less than a minute', '1 minute', '59 minutes', '1 h', '1 h 35 min', '47 h', '3 days']);
});

test('what an app uses, in words', () => {
  assert.equal(used('processor', use('Maps', 0.4)), 'less than 1% of the processor');
  assert.equal(used('memory', use('Maps', 3e8)), '300 MB');
  assert.equal(used('memory', use('Maps', 3e8, { ready: 3e8 })), '300 MB, kept ready');
  assert.equal(used('memory', use('Maps', 3e8, { ready: 1e8 })), '300 MB, 100 MB of it kept ready');
  assert.equal(used('battery', use('Maps', 34.4, { awake: 70 * MIN })), '34% · kept the phone awake for 1 h 10 min');
});

test('the verdict blames an app only with reason, and never sells closing apps as a boost', () => {
  const android = use('Android itself', 30, { id: '' });
  const now = (busy: number, ...apps: Use[]) => verdict('processor', { busy, on: null, apps }, fine);
  assert.match(now(30, android, use('Maps', 25)), /^Maps is working hard: 25%/);
  assert.doesNotMatch(now(30, use('Play services', 25, { stoppable: false })), /stop it/);
  assert.match(now(33, android, use('Maps', 3)), /33% busy\. No app/);
  assert.match(now(70, android), /mostly with Android itself/);

  const ram = (o: Overview) => verdict('memory', { busy: null, on: null, apps: [android, use('Maps', 3e8)] }, o);
  assert.match(ram(fine), /1 GB of 4 GB is free\. Memory is not slowing/);
  assert.match(ram(fine), /slower, not faster/);
  assert.match(ram({ ...fine, ramFree: 1e8 }), /The biggest: Maps\./);

  const day = (on: number, ...apps: Use[]) => verdict('battery', { busy: null, on, apps }, fine);
  assert.match(day(5 * MIN, use('Maps', 90)), /too short/);
  assert.match(day(600 * MIN, use('Maps', 50), use('Chat', 2, { awake: 90 * MIN })), /Chat kept your phone awake for 1 h 30 min.*limiting it saves/);
  assert.match(day(600 * MIN, use('Play services', 2, { awake: 90 * MIN, limitable: false })), /can’t be limited/);
  assert.match(day(600 * MIN, use('Chat', 2, { awake: 90 * MIN, limited: true })), /You limited it/);
  assert.match(day(600 * MIN, use('Chat', 2, { awake: 30 * MIN }), use('Maps', 10)), /no app stands out/);
  assert.match(day(600 * MIN, android, use('Maps', 50)), /Maps used the most: 50%/);
  assert.equal(day(600 * MIN, android), 'In 10 h on battery since the last full charge, no app stands out.');
});

test('Shizuku: each state has a next step, and old phones are told about the computer', () => {
  for (const state of ['missing', 'stopped', 'old', 'ask', 'refused'] as const) assert.ok(setup(state, 34)?.button, state);
  assert.equal(setup('ready', 34), null);
  assert.match(setup('stopped', 28)!.why, /computer/);
  assert.match(setup('stopped', 31)!.why, /after every restart/);
  assert.doesNotMatch(setup('stopped', 34)!.why, /computer|every restart/);
});

test('cleared caches are reported as they are', () => {
  assert.equal(cleared(84_000_000), 'The caches are cleared. That freed 84 MB.');
  assert.match(cleared(0), /almost nothing/);
});

test('only changes that still stand can be undone', () => {
  let at = 100;
  // Newest first, as the phone gives them.
  const d = (what: Done['what'], app = 'candy', permissions: string[] = []): Done => ({ at: at--, what, bytes: 0, names: app, app, permissions, group: null });
  const kinds = (past: Done[]) => undoable(past).map((x) => `${x.what} ${x.app}`);
  assert.deepEqual(kinds([d('freeze')]), ['freeze candy']);
  assert.deepEqual(kinds([d('unfreeze'), d('freeze')]), []);
  assert.deepEqual(kinds([d('freeze'), d('unfreeze'), d('freeze')]), ['freeze candy']);
  assert.deepEqual(kinds([d('block'), d('unfreeze'), d('remove', 'maps'), d('freeze'), d('limit')]), ['block candy', 'remove maps', 'limit candy']);
  assert.deepEqual(kinds([d('grant', 'candy', ['b', 'a']), d('revoke', 'candy', ['c']), d('revoke', 'candy', ['a', 'b'])]), ['revoke candy']);
  assert.deepEqual(kinds([d('stop'), d('moved', ''), d('uninstall', '')]), []);
});

test('built-in apps are sorted by what may happen to them', () => {
  const b = (name: string, state: BuiltIn['state'], safe: boolean): BuiltIn => ({ id: name, name, state, safe, about: '', removable: false, why: null });
  const all = [b('Tips', 'on', true), b('Maps', 'on', false), b('Music', 'removed', true), b('Egg', 'on', true), b('Chrome', 'frozen', false)];
  const names = (w: 'safe' | 'careful' | 'off') => shelf(all, w).map((a) => a.name);
  assert.deepEqual(names('safe'), ['Egg', 'Tips']);
  assert.deepEqual(names('careful'), ['Maps']);
  assert.deepEqual(names('off'), ['Chrome', 'Music']);
});

test('descriptions are shown without web addresses', () => {
  assert.equal(plain('Google Calendar (https://play.google.com/store/apps/details?id=x)'), 'Google Calendar');
  assert.equal(plain('https://a.b/c\n\n\nPrints files. See https://x.y for more.'), 'Prints files. See for more.');
});
