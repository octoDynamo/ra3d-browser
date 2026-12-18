import { beforeEach, expect, test } from 'vitest';
import { room, setRoom } from '../src/canvas/room.js';

beforeEach(() => Object.assign(room, { width: 1280, height: 776.8 }));

test('another size is news, once', () => {
  expect(setRoom(1536, 864)).toBe(true);
  expect(room).toEqual({ width: 1536, height: 864 });
  expect(setRoom(1536, 864)).toBe(false);
});
test('a part of a pixel is not news, or the zoom would start again on the way', () => {
  expect(setRoom(1280, 777)).toBe(false);
  expect(room.height).toBe(776.8);
});
test('a size that is not known changes nothing', () => {
  expect(setRoom(undefined, undefined)).toBe(false);
  expect(setRoom(0, 0)).toBe(false);
  expect(room).toEqual({ width: 1280, height: 776.8 });
});
