import { expect, test } from 'vitest';
import { computeFlip } from '../src/canvas/transition.js';

test('full screen into card', () => {
  expect(computeFlip({ x: 0, y: 0, width: 1600, height: 1000 }, { x: 100, y: 50, width: 320, height: 200 }))
    .toEqual({ tx: 100, ty: 50, scale: 0.2 });
});
test('identical rects is identity', () => {
  const a = { x: 3, y: 4, width: 10, height: 10 };
  expect(computeFlip(a, a)).toEqual({ tx: 0, ty: 0, scale: 1 });
});
