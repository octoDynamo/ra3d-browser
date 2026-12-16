import { expect, test } from 'vitest';
import { parseInput } from '../src/canvas/palette.js';

test.each([
  ['example.com', 'url', 'https://example.com/'],
  ['example.com:8080/x', 'url', 'https://example.com:8080/x'],
  ['https://a.b/c?d', 'url', 'https://a.b/c?d'],
  ['http://localhost:3000', 'url', 'http://localhost:3000/'],
  ['rust borrow checker', 'search', 'rust borrow checker'],
  ['what is node.js', 'search', 'what is node.js'],
  ['me@example.com', 'search', 'me@example.com'],
  ['>close', 'close', ''],
])('%s -> %s', (text, type, value) => {
  expect(parseInput(text)).toEqual({ type, value });
});
test.each(['javascript:alert(1)', 'javascript:alert(document.cookie)', 'data:text/html,a.b', 'file:///C:/a.txt', 'about:config'])(
  'never navigates to %s', (text) => expect(parseInput(text).type).toBe('search'));
