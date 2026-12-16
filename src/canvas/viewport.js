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

/** Keeps the view if the card is fully on screen, otherwise centres the card. */
export function reveal(v, card, screenW, screenH) {
  const x = card.x * v.scale + v.x;
  const y = card.y * v.scale + v.y;
  const w = CARD_W * v.scale;
  const h = CARD_H * v.scale;
  if (x >= 0 && y >= 0 && x + w <= screenW && y + h <= screenH) return v;
  return { ...v, x: v.x + (screenW - w) / 2 - x, y: v.y + (screenH - h) / 2 - y };
}
