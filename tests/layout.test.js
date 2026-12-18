import { expect, test } from 'vitest';
import { isUntouched, placeNewCard, tidy, tubeFor } from '../src/background/layout.js';
import { CARD_W, CARD_H, GAP } from '../src/shared/types.js';

const card = (cardId, x, y, parentId = null) => ({ cardId, x, y, parentId });
const anyOverlap = (cards) =>
  cards.some((a, i) =>
    cards.slice(i + 1).some((b) => Math.abs(a.x - b.x) < CARD_W && Math.abs(a.y - b.y) < CARD_H));
const grow = (n, parentOf = () => null, total) => {
  const cards = [];
  for (let i = 0; i < n; i++) {
    const { x, y } = placeNewCard(cards, parentOf(i, cards), total);
    cards.push(card(String(i), x, y, parentOf(i, cards)));
  }
  return cards;
};
const size = (cards) => [
  Math.max(...cards.map((c) => c.x)) - Math.min(...cards.map((c) => c.x)) + CARD_W,
  Math.max(...cards.map((c) => c.y)) - Math.min(...cards.map((c) => c.y)) + CARD_H,
];

test('first card goes to origin', () => {
  expect(placeNewCard([], null)).toEqual({ x: 0, y: 0 });
});
test('child goes right of parent', () => {
  expect(placeNewCard([card('p', 0, 0)], 'p')).toEqual({ x: CARD_W + GAP, y: 0 });
});
test('second child stacks below first child', () => {
  const cards = [card('p', 0, 0), card('c1', CARD_W + GAP, 0, 'p')];
  expect(placeNewCard(cards, 'p')).toEqual({ x: CARD_W + GAP, y: CARD_H + GAP });
});
test('unknown parent is treated as a root', () => {
  expect(placeNewCard([card('p', 0, 0)], 'gone')).toEqual({ x: CARD_W + GAP, y: 0 });
});
test('300 cards never overlap', () => {
  const cards = grow(300, (i, all) => (i ? all[Math.floor(i / 3)].cardId : null));
  expect(anyOverlap(cards)).toBe(false);
});
test('pages without a parent fill a screen-shaped block, not one long row', () => {
  for (const n of [5, 12, 30, 100]) {
    const [w, h] = size(grow(n));
    expect(w / h, `${n} pages`).toBeGreaterThan(0.9);
    expect(w / h, `${n} pages`).toBeLessThan(3.2);
  }
});
test('a child of a card in the middle of a full grid still lands close by', () => {
  const cards = grow(49);
  const parent = cards[24];
  const spot = placeNewCard(cards, parent.cardId);
  expect(anyOverlap([...cards, card('new', spot.x, spot.y)])).toBe(false);
  expect(Math.hypot(spot.x - parent.x, spot.y - parent.y)).toBeLessThan(1700); // 49 pages are 2800 px wide
});
test('a card dragged to an odd position never makes a new one overlap', () => {
  const cards = [card('a', 137, 61), card('b', 400, -90), card('c', 290, 211)];
  for (const parent of [null, 'a', 'b', 'c', 'a', 'a']) {
    const { x, y } = placeNewCard(cards, parent);
    cards.push(card(`n${cards.length}`, x, y, parent));
  }
  expect(anyOverlap(cards.slice(3))).toBe(false);
  for (const c of cards.slice(3)) expect(anyOverlap([c, ...cards.slice(0, 3)].slice(0, 2))).toBe(false);
});
test('tidy turns a long row into a block and keeps families together', () => {
  const cards = Array.from({ length: 20 }, (_, i) => card(String(i), i * (CARD_W + GAP), 0));
  cards.push(card('child', 9999, 5000, '7'), card('grandchild', -4000, 0, 'child'));
  tidy(cards);
  expect(anyOverlap(cards)).toBe(false);
  expect(size(cards)[0]).toBeLessThan(8 * (CARD_W + GAP));
  const at = Object.fromEntries(cards.map((c) => [c.cardId, c]));
  expect([at[0].x, at[0].y]).toEqual([0, 0]);
  expect(at.child).toMatchObject({ x: at[7].x + CARD_W + GAP, y: at[7].y });
  expect(Math.hypot(at.grandchild.x - at.child.x, at.grandchild.y - at.child.y)).toBeLessThan(800);
});
test('tidy survives cards that are each other\'s parent', () => {
  const cards = [card('a', 0, 0, 'b'), card('b', 0, 0, 'a')];
  tidy(cards);
  expect(anyOverlap(cards)).toBe(false);
});
test('pages opened from each other share a colour, others take turns', () => {
  const cards = [];
  const add = (cardId, parentId = null) => cards.push({ ...card(cardId, 0, 0, parentId), tube: tubeFor(cards, parentId) });
  add('a');
  add('b');
  add('a1', 'a');
  add('a2', 'a1');
  add('c');
  add('d');
  add('e');
  add('lost', 'closed long ago');
  expect(Object.fromEntries(cards.map((c) => [c.cardId, c.tube]))).toEqual({ a: 0, b: 1, a1: 0, a2: 0, c: 2, d: 3, e: 0, lost: 1 });
});
test('a hand-placed card is recognised', () => {
  expect(isUntouched(grow(20))).toBe(true);
  expect(isUntouched([...grow(3), card('x', 412, 97)])).toBe(false);
});
