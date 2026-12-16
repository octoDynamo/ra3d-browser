import { CARD_W, CARD_H } from '../shared/types.js';

/** @typedef {{x: number, y: number, scale: number}} View
 *  screen = world * scale + (x, y) */

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 2;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export const screenToWorld = (v, sx, sy) => ({ x: (sx - v.x) / v.scale, y: (sy - v.y) / v.scale });

/** Zooms while keeping the world point under (sx, sy) where it is. */
export function zoomAt(v, sx, sy, factor) {
  const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE);
  const p = screenToWorld(v, sx, sy);
  return { x: sx - p.x * scale, y: sy - p.y * scale, scale };
}

export const toTransform = (v) => `translate(${v.x}px, ${v.y}px) scale(${v.scale})`;

/** Goes a share (0 to 1) of the way from one view to another, and arrives when it is close. */
export function approach(from, to, share) {
  const near = Math.hypot(to.x - from.x, to.y - from.y) < 0.5 && Math.abs(to.scale / from.scale - 1) < 0.001;
  if (near) return to;
  const mix = (key) => from[key] + (to[key] - from[key]) * share;
  return { x: mix('x'), y: mix('y'), scale: mix('scale') };
}

/** The view that shows every card, centred, never magnified. */
export function fitAll(cards, screenW, screenH, margin = 80) {
  if (!cards.length) return { x: 0, y: 0, scale: 1 };
  const left = Math.min(...cards.map((c) => c.x));
  const top = Math.min(...cards.map((c) => c.y));
  const w = Math.max(...cards.map((c) => c.x)) + CARD_W - left;
  const h = Math.max(...cards.map((c) => c.y)) + CARD_H - top;
  const scale = clamp(Math.min((screenW - 2 * margin) / w, (screenH - 2 * margin) / h), MIN_SCALE, 1);
  return {
    x: (screenW - w * scale) / 2 - left * scale,
    y: (screenH - h * scale) / 2 - top * scale,
    scale,
  };
}

/** The view in which one card is exactly as wide as the screen. */
export function fillWith(card, screenW) {
  const scale = screenW / CARD_W;
  return { x: -card.x * scale, y: -card.y * scale, scale };
}

/** Where a card is on screen. */
export const cardRect = (v, card) =>
  ({ x: card.x * v.scale + v.x, y: card.y * v.scale + v.y, width: CARD_W * v.scale, height: CARD_H * v.scale });

/** Keeps the view if the card is fully on screen, otherwise centres the card. */
export function reveal(v, card, screenW, screenH) {
  const { x, y, width, height } = cardRect(v, card);
  if (x >= 0 && y >= 0 && x + width <= screenW && y + height <= screenH) return v;
  return { ...v, x: v.x + (screenW - width) / 2 - x, y: v.y + (screenH - height) / 2 - y };
}

/** The card an arrow key leads to: the closest one in direction (dx, dy), or undefined. */
export function neighbor(cards, from, dx, dy) {
  let best;
  let bestCost = Infinity;
  for (const card of cards) {
    const ahead = (card.x - from.x) * dx + (card.y - from.y) * dy;
    const aside = Math.abs((card.x - from.x) * dy) + Math.abs((card.y - from.y) * dx);
    const cost = ahead + 2 * aside; // straight ahead beats diagonal
    if (ahead > 0 && ahead >= aside / 2 && cost < bestCost) [best, bestCost] = [card, cost];
  }
  return best;
}
