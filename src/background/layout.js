import { CARD_W, CARD_H, GAP } from '../shared/types.js';

const overlaps = (a, b) =>
  a.x < b.x + CARD_W && a.x + CARD_W > b.x && a.y < b.y + CARD_H && a.y + CARD_H > b.y;

/**
 * Where a new card goes: right of its parent, or right of the rightmost root
 * card when it has none, then down until the spot is free.
 * @param {import('../shared/types.js').Card[]} cards
 * @param {string|null} parentId
 */
export function placeNewCard(cards, parentId) {
  const roots = cards.filter((c) => !c.parentId);
  const anchor =
    cards.find((c) => c.cardId === parentId) ??
    roots.reduce((best, c) => (!best || c.x > best.x ? c : best), null);

  const spot = anchor ? { x: anchor.x + CARD_W + GAP, y: anchor.y } : { x: 0, y: 0 };
  while (cards.some((c) => overlaps(spot, c))) spot.y += CARD_H + GAP;
  return spot;
}
