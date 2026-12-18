import { CARD_W, CARD_H, GAP, TUBES } from '../shared/types.js';

const STEP_X = CARD_W + GAP;
const STEP_Y = CARD_H + GAP;

export const isFree = (cards, spot) =>
  !cards.some((c) =>
    spot.x < c.x + CARD_W && spot.x + CARD_W > c.x && spot.y < c.y + CARD_H && spot.y + CARD_H > c.y);

/** The colour of a new card: the one of the page it was opened from, or else the next in turn. */
export function tubeFor(cards, parentId) {
  const parent = cards.find((c) => c.cardId === parentId);
  return parent?.tube ?? cards.filter((c) => !c.parentId && c.tube !== undefined).length % TUBES;
}

/**
 * Where a new card goes: beside its parent, or in the next free place of the grid when it
 * has none.
 * @param {import('../shared/types.js').Card[]} cards
 * @param {string|null} parentId
 * @param {number} total how many cards the map will hold; decides how wide the grid is
 */
export function placeNewCard(cards, parentId, total = cards.length + 1) {
  const parent = cards.find((c) => c.cardId === parentId);
  return parent ? besideParent(cards, parent) : nextInGrid(cards, total);
}

// Rows are filled like lines of text. The 1.2 makes the whole grid as wide as a screen is,
// so that "show everything" leaves the cards as large as possible.
function nextInGrid(cards, total) {
  const columns = Math.max(4, Math.ceil(Math.sqrt(total * 1.2)));
  for (let i = 0; ; i++) {
    const spot = { x: (i % columns) * STEP_X, y: Math.floor(i / columns) * STEP_Y };
    if (isFree(cards, spot)) return spot;
  }
}

// The free place nearest to the one right of the parent. One card can block at most four
// places, so a square with more than four places per card always has a free one.
function besideParent(cards, parent) {
  const reach = Math.ceil(Math.sqrt(cards.length)) + 1;
  const outward = [0, ...Array.from({ length: reach }, (_, i) => [i + 1, -i - 1]).flat()]; // 0, 1, -1, 2, -2...
  return outward
    .flatMap((i) => outward.map((j) => ({ x: i * STEP_X, y: j * STEP_Y })))
    .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)) // equal distances keep their order: right, then down
    .map((d) => ({ x: parent.x + STEP_X + d.x, y: parent.y + d.y }))
    .find((spot) => isFree(cards, spot));
}

/** Places all cards again, as if they were opened now in the order they are read: no holes, no long rows. */
export function tidy(cards) {
  const ids = new Set(cards.map((c) => c.cardId));
  const readingOrder = (a, b) => Math.round(a.y / STEP_Y) - Math.round(b.y / STEP_Y) || a.x - b.x;
  const waiting = [...cards].sort(readingOrder);
  const placed = [];
  const place = (card) => {
    if (placed.includes(card)) return;
    Object.assign(card, placeNewCard(placed, card.parentId, cards.length));
    placed.push(card);
    waiting.filter((c) => c.parentId === card.cardId).forEach(place);
  };
  waiting.filter((c) => !ids.has(c.parentId)).forEach(place);
  waiting.forEach(place); // cards whose parents form a circle; should not happen, must not get lost
}

/** True while every card still sits where ra3d put it, so moving them destroys nobody's work. */
export const isUntouched = (cards) => cards.every((c) => c.x % STEP_X === 0 && c.y % STEP_Y === 0);
