import { expect, test } from 'vitest';
import { placeNewCard } from '../src/background/layout.js';
import { CARD_W, CARD_H, GAP } from '../src/shared/types.js';

const card = (cardId, x, y, parentId = null) => ({ cardId, x, y, parentId });
const anyOverlap = (cards) =>
  cards.some((a, i) =>
    cards.slice(i + 1).some((b) => Math.abs(a.x - b.x) < CARD_W && Math.abs(a.y - b.y) < CARD_H));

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
  const cards = [];
  for (let i = 0; i < 300; i++) {
    const parent = i ? cards[Math.floor(i / 3)].cardId : null;
    const { x, y } = placeNewCard(cards, parent);
    cards.push(card(String(i), x, y, parent));
  }
  expect(anyOverlap(cards)).toBe(false);
});
