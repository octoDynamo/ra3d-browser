import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { SPRING, pullFor, spring } from '../src/canvas/motion.js';

test('from rest, a spring gets closer all the time, never past its goal, and is there in time', () => {
  let [place, speed] = [0, 0];
  for (let ms = 0; ms < 260; ms += 5) {
    const [next, nextSpeed] = spring(place, speed, 100, pullFor(260), 5);
    expect(next).toBeGreaterThan(place);
    expect(next).toBeLessThanOrEqual(100);
    [place, speed] = [next, nextSpeed];
  }
  expect(place).toBeGreaterThan(99.9);
});
test('it moves the same however many pictures a second there are', () => {
  const run = (steps) => {
    let state = [0, 2.5];
    for (let i = 0; i < steps; i++) state = spring(...state, 100, 0.03, 120 / steps);
    return state;
  };
  for (const steps of [2, 7, 17]) {
    expect(run(steps)[0]).toBeCloseTo(run(1)[0], 8);
    expect(run(steps)[1]).toBeCloseTo(run(1)[1], 8);
  }
});
test('sent somewhere else on the way, it goes on with the speed it has', () => {
  const [place, speed] = spring(0, 0, 100, 0.03, 40);
  const [a] = spring(place, speed, 100, 0.03, 0.01);
  const [b] = spring(place, speed, -500, 0.03, 0.01);
  expect((a - place) / 0.01).toBeCloseTo(speed, 2);
  expect((b - place) / 0.01).toBeCloseTo(speed, 1);
});
test.each(['src/canvas/canvas.css', 'chrome/userChrome.css'])('%s holds the same spring', async (file) => {
  expect((await readFile(file, 'utf8')).match(/spring: (linear\([^)]*\));/)?.[1]).toBe(SPRING);
});
