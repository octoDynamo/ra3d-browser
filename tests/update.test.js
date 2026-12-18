import { expect, test } from 'vitest';
import { WEEK, isOld, madeOn } from '../src/canvas/update.js';

const BUILD = '20261215210712';
const day = (text) => Date.parse(`${text}T12:00:00Z`);

test('the build number says when the engine was made', () => {
  expect(madeOn(BUILD)).toBe(Date.UTC(2026, 11, 15));
});
test('a reminder comes after a month, and not while it was put off', () => {
  expect(isOld(BUILD, 0, day('2027-01-13'))).toBe(false);
  expect(isOld(BUILD, 0, day('2027-01-15'))).toBe(true);
  expect(isOld(BUILD, day('2027-01-15') + WEEK, day('2027-01-20'))).toBe(false);
  expect(isOld(BUILD, day('2027-01-15') + WEEK, day('2027-01-23'))).toBe(true);
});
test('a number that says nothing never reminds', () => {
  expect(isOld('', 0, day('2099-01-01'))).toBe(false);
  expect(isOld('unknown', 0, day('2099-01-01'))).toBe(false);
});
