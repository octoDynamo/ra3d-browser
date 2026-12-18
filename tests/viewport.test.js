import { expect, test } from 'vitest';
import { cardRect, fillWith, fitAll, follow, keepInSight, neighbor, reveal, screenToWorld, toTransform, zoomAt } from '../src/canvas/viewport.js';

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
test('fillWith makes a card exactly as wide as the screen', () => {
  expect(cardRect(fillWith({ x: 720, y: -240 }, 1600), { x: 720, y: -240 })).toEqual({ x: 0, y: 0, width: 1600, height: 1000 });
});
test('the ground follows only a share of a movement', () => {
  const v = { x: 100, y: 50, scale: 1 };
  const far = { x: 7, y: 9, scale: 1 };
  expect(follow(far, v, { x: 300, y: 50, scale: 1 }, 0.35)).toEqual({ x: 7 + 70, y: 9, scale: 1 });
});
test('the ground grows around the same point of the screen as the map', () => {
  const [v, far] = [{ x: 100, y: 50, scale: 1 }, { x: -30, y: 12, scale: 1.2 }];
  const next = follow(far, v, zoomAt(v, 640, 360, 1.7), 0.35);
  const [before, after] = [screenToWorld(far, 640, 360), screenToWorld(next, 640, 360)];
  expect(after.x).toBeCloseTo(before.x);
  expect(after.y).toBeCloseTo(before.y);
  expect(next.scale).toBeCloseTo(1.2 * 1.7 ** 0.35);
});
test('a thrown map never leaves the screen completely', () => {
  const cards = [{ x: 0, y: 0 }, { x: 1000, y: 400 }];
  for (const [x, y] of [[9e4, 0], [-9e4, 9e4], [0, -9e4]]) {
    const v = keepInSight({ x, y, scale: 0.5 }, cards, 1000, 800);
    const [left, right] = [v.x, v.x + 1320 * 0.5];
    const [top, bottom] = [v.y, v.y + 600 * 0.5];
    expect(left).toBeLessThanOrEqual(1000 - 120);
    expect(right).toBeGreaterThanOrEqual(120);
    expect(top).toBeLessThanOrEqual(800 - 120);
    expect(bottom).toBeGreaterThanOrEqual(120);
  }
  const fine = { x: 40, y: 60, scale: 0.5 };
  expect(keepInSight(fine, cards, 1000, 800)).toEqual(fine);
  expect(keepInSight(fine, [], 1000, 800)).toEqual(fine);
});
test('arrow keys go to the closest card in that direction', () => {
  const at = (x, y) => ({ x: x * 360, y: y * 240 });
  const [a, right, farRight, below, diagonal] = [at(0, 0), at(1, 0), at(2, 0), at(0, 1), at(1, 1)];
  const all = [farRight, diagonal, below, right, a];
  expect(neighbor(all, a, 1, 0)).toBe(right);
  expect(neighbor(all, a, 0, 1)).toBe(below);
  expect(neighbor(all, a, -1, 0)).toBe(undefined);
  expect(neighbor(all, right, -1, 0)).toBe(a);
  expect(neighbor(all, right, 0, 1)).toBe(diagonal);
  expect(neighbor([a, diagonal], a, 1, 0)).toBe(diagonal); // nothing straight ahead, so the diagonal one
});
