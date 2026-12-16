import { expect, test } from 'vitest';
import { isCapturable, isSensitive, toDomain } from '../src/shared/sensitive.js';

test('isSensitive matches hosts and subdomains only', () => {
  expect(isSensitive('https://www.mybank.ma/login', ['mybank.ma'])).toBe(true);
  expect(isSensitive('https://notmybank.ma/', ['mybank.ma'])).toBe(false);
  expect(isSensitive('https://evil.com/?mybank.ma', ['mybank.ma'])).toBe(false);
  expect(isSensitive('not a url', [])).toBe(true);
});
test('isCapturable allows only web pages', () => {
  expect(isCapturable('about:config')).toBe(false);
  expect(isCapturable('moz-extension://abc/canvas.html')).toBe(false);
  expect(isCapturable(undefined)).toBe(false);
  expect(isCapturable('https://example.com')).toBe(true);
});
test('toDomain normalises typed input', () => {
  expect(toDomain(' https://www.MyBank.ma/login ')).toBe('mybank.ma');
  expect(toDomain('*.mybank.ma')).toBe('mybank.ma');
  expect(toDomain('')).toBe(null);
  expect(toDomain('two words')).toBe(null);
});
