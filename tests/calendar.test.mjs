import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valabilitatea } from '../services/valabilitate.ts';

test('Local calendar dates across the Romanian daylight saving transition', () => {
  for (const hour of [0, 12, 23]) {
    const today = new Date(2026, 2, 28, hour, 59);
    for (const [date, expected] of [['2026-03-27', -1], ['2026-03-28', 0], ['2026-03-29', 1], ['2026-03-30', 2], ['2026-04-27', 30]]) {
      assert.equal(valabilitatea(date, today).zile, expected);
    }
    assert.equal(valabilitatea('2026-04-27', today).stare, 'aproape');
    assert.equal(valabilitatea('2026-04-28', today).stare, 'valabil');
    assert.equal(valabilitatea('2026-02-31', today), null);
  }
});
