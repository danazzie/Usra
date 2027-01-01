import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fixWeekdays, longDate, wrongWeekdays } from '../src/dates.ts';

const TODAY = '2027-01-01';

test('a date is written with its own weekday', () => {
  assert.equal(longDate('2027-01-24'), 'Sunday 24 January 2027');
  assert.equal(longDate('2024-02-29'), 'Thursday 29 February 2024');
});

test('a wrong weekday is corrected; everything else is left alone', () => {
  assert.equal(fixWeekdays('From Saturday 24 January 2027, then Monday 4 January.', TODAY), 'From Sunday 24 January 2027, then Monday 4 January.');
  assert.equal(fixWeekdays('Saturday, 24 January 2027 and Saturday 23 January 2027', TODAY), 'Sunday, 24 January 2027 and Saturday 23 January 2027');
  for (const right of ['Sunday 24 January 2027', 'See you on Saturday at 3:30 pm', 'Friday 14 August', 'Monday 31 February 2027', '24 January 2027'])
    assert.equal(fixWeekdays(right, TODAY), right);
});

test('without a year, the nearest one decides', () => {
  // 24 January is a Saturday in 2026, a Sunday in 2027 and a Monday in 2028.
  assert.deepEqual(wrongWeekdays('on Tuesday 24 January', TODAY), [{ found: 'Tuesday 24 January', right: 'Sunday 24 January' }]);
});
