import { expect, test } from 'vitest';
import { fitAll, reveal, screenToWorld, toTransform, zoomAt } from '../src/canvas/viewport.js';

test('zoomAt keeps the point under the cursor fixed', () => {
  const v = { x: 10, y: 20, scale: 1 };
  const before = screenToWorld(v, 300, 200);
  const after = screenToWorld(zoomAt(v, 300, 200, 1.5), 300, 200);
  expect(after.x).toBeCloseTo(before.x);
  expect(after.y).toBeCloseTo(before.y);
});
test('scale is clamped', () => {
  expect(zoomAt({ x: 0, y: 0, scale: 1 }, 0, 0, 100).scale).toBe(2);
  expect(zoomAt({ x: 0, y: 0, scale: 1 }, 0, 0, 0.001).scale).toBe(0.1);
});
test('toTransform format', () => {
  expect(toTransform({ x: 5, y: -3, scale: 0.5 })).toBe('translate(5px, -3px) scale(0.5)');
});
test('fitAll on no cards returns identity', () => {
  expect(fitAll([], 1000, 800)).toEqual({ x: 0, y: 0, scale: 1 });
});
test('fitAll puts every card on screen', () => {
  const cards = [{ x: -900, y: -300 }, { x: 2000, y: 1500 }];
  const v = fitAll(cards, 1000, 800);
  for (const c of cards) {
    expect(c.x * v.scale + v.x).toBeGreaterThanOrEqual(0);
    expect((c.x + 320) * v.scale + v.x).toBeLessThanOrEqual(1000);
    expect((c.y + 200) * v.scale + v.y).toBeLessThanOrEqual(800);
  }
});
test('reveal leaves a visible card alone and centres a hidden one', () => {
  const v = { x: 0, y: 0, scale: 1 };
  expect(reveal(v, { x: 10, y: 10 }, 1000, 800)).toBe(v);
  expect(reveal(v, { x: 5000, y: 0 }, 1000, 800)).toEqual({ x: -4660, y: 300, scale: 1 });
});
