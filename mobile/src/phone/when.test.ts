import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stamp } from './commands.ts';
import { parseWhen, sayWhen } from './when.ts';

const NOW = new Date(2026, 11, 15, 15, 0); // 15 December 2026, 3 pm
const at = (t: string) => {
  const d = parseWhen(t, NOW);
  return d && stamp(d);
};

test('times are read the way people type them', () => {
  assert.equal(at('6:30 pm'), '2026-12-15 18:30');
  assert.equal(at('9 am'), '2026-12-16 09:00');
  assert.equal(at('tomorrow at 9'), '2026-12-16 09:00');
  assert.equal(at('Today 5 pm'), '2026-12-15 17:00');
  assert.equal(at('tomorrow midnight'), '2026-12-16 00:00');
  assert.equal(at('in 20 minutes'), '2026-12-15 15:20');
  assert.equal(at('in 2 days'), '2026-12-17 15:00');
  assert.equal(at('25 Dec 18:00'), '2026-12-25 18:00');
  assert.equal(at('3 January, 8:15 am'), '2027-01-03 08:15');
  assert.equal(at('3 Jan 2028 8 am'), '2028-01-03 08:00');
});

test('what makes no sense, or has passed, is refused', () => {
  for (const bad of ['', 'soon', 'today 2 pm', '31 feb 2027 10:00', '5 foo 10:00', '25 dec', 'tomorrow', '3 Jan 2020 8 am']) assert.equal(at(bad), null, bad);
});

test('a saved time can be shown and read back', () => {
  for (const d of [new Date(2026, 11, 15, 18, 5), new Date(2026, 11, 16, 0, 0), new Date(2026, 11, 31, 12, 0), new Date(2027, 5, 1, 9, 30)]) {
    assert.equal(at(sayWhen(d, NOW)), stamp(d), sayWhen(d, NOW));
  }
});
