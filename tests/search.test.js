import { expect, test } from 'vitest';
import { parseInput, suggest } from '../src/canvas/search.js';

test.each([
  ['example.com', 'url', 'https://example.com/'],
  ['example.com:8080/x', 'url', 'https://example.com:8080/x'],
  ['https://a.b/c?d', 'url', 'https://a.b/c?d'],
  ['http://localhost:3000', 'url', 'http://localhost:3000/'],
  ['localhost:3000', 'url', 'http://localhost:3000/'],
  ['192.168.1.1', 'url', 'http://192.168.1.1/'],
  ['printer.local/status', 'url', 'http://printer.local/status'],
  ['1.1.1.1', 'url', 'https://1.1.1.1/'],
  ['10.5', 'search', '10.5'],
  ['node.js', 'search', 'node.js'],
  ['nodejs.org/en/index.html', 'url', 'https://nodejs.org/en/index.html'],
  ['localhost is not working', 'search', 'localhost is not working'],
  ['rust borrow checker', 'search', 'rust borrow checker'],
  ['what is node.js', 'search', 'what is node.js'],
  ['me@example.com', 'search', 'me@example.com'],
  ['>close', 'close', ''],
])('%s -> %s', (text, type, value) => {
  expect(parseInput(text)).toEqual({ type, value });
});
test.each(['javascript:alert(1)', 'javascript:alert(document.cookie)', 'data:text/html,a.b', 'file:///C:/a.txt', 'about:config'])(
  'never navigates to %s', (text) => expect(parseInput(text).type).toBe('search'));

// --- What the palette offers ---------------------------------------------------

const NOW = Date.UTC(2026, 0, 31);
const DAY = 24 * 60 * 60 * 1000;
const open = [
  { cardId: 'mail', title: 'Inbox (3) – Proton Mail', url: 'https://mail.proton.me/u/0/inbox', seen: 5 },
  { cardId: 'trains', title: 'Night trains of Europe', url: 'https://www.trains.example/night', seen: 9 },
  { cardId: 'cafe', title: 'Café au lait', url: 'https://food.example/cafe', seen: 7 },
  { cardId: 'now', title: 'The page I am on', url: 'https://here.example/', seen: 10 },
];
const past = (title, url, visitCount = 1, days = 1) => ({ title, url, visitCount, lastVisitTime: NOW - days * DAY });
const rows = (text, visited = []) => suggest(text, open, visited, 'now', NOW).map((r) => `${r.type}:${r.value}`);

test('nothing typed: the pages used last, without the one you come from', () => {
  expect(rows('')).toEqual(['page:trains', 'page:cafe', 'page:mail']);
});
test('the name of an open page leads there, and the web comes after it', () => {
  expect(rows('night tr')).toEqual(['page:trains', 'search:night tr']);
  expect(rows('proton')).toEqual(['page:mail', 'search:proton']);
});
test('accents and capital letters do not matter', () => {
  expect(rows('CAFE')[0]).toBe('page:cafe');
  expect(rows('café')[0]).toBe('page:cafe');
});
test('every word has to fit, in any order, but only at the start of a word', () => {
  expect(rows('europe night')[0]).toBe('page:trains');
  expect(rows('europe bread')).toEqual(['search:europe bread']);
  expect(rows('rains')).toEqual(['search:rains']);
});
test('a word that is only in the address does not put a page before the web', () => {
  expect(rows('proton u')).toEqual(['search:proton u', 'page:mail']);
});
test('a page you visited beats the web when it is called like that, and follows it otherwise', () => {
  const visited = [
    past('GitHub', 'https://github.com/', 50),
    past('How to leave GitHub', 'https://blog.example/leave'),
  ];
  expect(rows('git', visited)).toEqual(['visited:https://github.com/', 'search:git', 'visited:https://blog.example/leave']);
});
test('among visited pages, often and lately wins', () => {
  const visited = [
    past('Weather old', 'https://weather.example/old', 3, 200),
    past('Weather daily', 'https://weather.example/daily', 40, 1),
    past('Weather once', 'https://weather.example/once', 1, 2),
  ];
  expect(rows('weather', visited).slice(0, 3)).toEqual([
    'visited:https://weather.example/daily', 'visited:https://weather.example/once', 'visited:https://weather.example/old',
  ]);
});
test('a page that is open is not offered a second time as visited', () => {
  const visited = [past('Night trains of Europe', 'https://www.trains.example/night/#map')];
  expect(rows('night', visited)).toEqual(['page:trains', 'search:night']);
});
test('an address is meant literally, unless that very page is open', () => {
  expect(rows('trains.example')).toEqual(['url:https://trains.example/', 'page:trains']);
  for (const typed of ['https://www.trains.example/night', 'trains.example/night/', 'www.trains.example/night#top']) {
    expect(rows(typed).slice(0, 2)).toEqual(['page:trains', expect.stringMatching(/^url:/)]);
  }
});
test('only web pages are offered from the history', () => {
  expect(rows('notes', [past('Notes', 'file:///C:/notes.html'), past('Notes', 'moz-extension://x/notes')])).toEqual(['search:notes']);
});
test('signs without letters are looked up on the web and match no page', () => {
  expect(rows('???')).toEqual(['search:???']);
});
