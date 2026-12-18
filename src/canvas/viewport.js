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

/**
 * Where something far behind the map goes when the map moves: it follows only a share (0 to 1)
 * of every movement, as mountains do beside a train. It grows and shrinks around the same point
 * of the screen as the map.
 */
export function follow(far, from, to, share) {
  const zoom = to.scale / from.scale;
  const farZoom = zoom ** share;
  const part = Math.abs(zoom - 1) < 1e-6 ? share : (1 - farZoom) / (1 - zoom);
  return {
    x: farZoom * far.x + (to.x - zoom * from.x) * part,
    y: farZoom * far.y + (to.y - zoom * from.y) * part,
    scale: far.scale * farZoom,
  };
}

const bounds = (cards) => ({
  left: Math.min(...cards.map((c) => c.x)),
  top: Math.min(...cards.map((c) => c.y)),
  right: Math.max(...cards.map((c) => c.x)) + CARD_W,
  bottom: Math.max(...cards.map((c) => c.y)) + CARD_H,
});

/** The view that shows every card, centred, never magnified. */
export function fitAll(cards, screenW, screenH, margin = 80) {
  if (!cards.length) return { x: 0, y: 0, scale: 1 };
  const { left, top, right, bottom } = bounds(cards);
  const [w, h] = [right - left, bottom - top];
  const scale = clamp(Math.min((screenW - 2 * margin) / w, (screenH - 2 * margin) / h), MIN_SCALE, 1);
  return {
    x: (screenW - w * scale) / 2 - left * scale,
    y: (screenH - h * scale) / 2 - top * scale,
    scale,
  };
}

/** Keeps a thrown map from getting lost: a part of it always stays on the screen. */
export function keepInSight(v, cards, screenW, screenH, margin = 120) {
  if (!cards.length) return v;
  const { left, top, right, bottom } = bounds(cards);
  return {
    x: clamp(v.x, margin - right * v.scale, screenW - margin - left * v.scale),
    y: clamp(v.y, margin - bottom * v.scale, screenH - margin - top * v.scale),
    scale: v.scale,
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
