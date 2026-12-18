import { expect, test } from 'vitest';
import { ends } from '../src/canvas/links.js';

const at = (x, y) => ({ x, y });
test('a line to a card beside it goes from side to side', () => {
  expect(ends(at(0, 0), at(360, 0))).toEqual({ sideways: true, a: at(320, 100), b: at(360, 100) });
  expect(ends(at(360, 240), at(0, 0))).toEqual({ sideways: true, a: at(360, 340), b: at(320, 100) });
});
test('a line to a card above or below goes from edge to edge', () => {
  expect(ends(at(0, 0), at(0, 240))).toEqual({ sideways: false, a: at(160, 200), b: at(160, 240) });
  expect(ends(at(0, 240), at(40, 0))).toEqual({ sideways: false, a: at(160, 240), b: at(200, 200) });
});
