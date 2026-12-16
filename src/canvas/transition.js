// The zoom between a page and its card. It works like a camera: the map is one big sheet, and
// only the sheet's transform changes. The picture of the page lies on the sheet too, exactly
// over its card, so the two cannot drift apart. The browser's compositor runs transform and
// opacity animations by itself, so busy scripts cannot make them stutter.
import { fillWith, toTransform } from './viewport.js';

const DURATION = 220;
const FADE = 90;
const EASING = 'cubic-bezier(0.2, 0, 0, 1)';

function animate(el, frames, duration, easing) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  return el.animate(frames, { duration: calm ? 0 : duration, easing, fill: 'both' }).finished;
}
const move = (world, ...views) =>
  animate(world, views.map((v) => ({ transform: toTransform(v) })), DURATION, EASING);
const fade = (picture, ...opacity) => animate(picture, { opacity }, FADE, 'linear');

/** Zooms out of a card that fills the window. */
export async function zoomOut(world, picture, card, view) {
  await move(world, fillWith(card, innerWidth), view);
  await fade(picture, 1, 0); // it has the window's shape, and the card does not quite
}

/** Zooms into a card until it fills the window. */
export async function zoomInto(world, picture, card, view) {
  fade(picture, 0, 1);
  await move(world, view, fillWith(card, innerWidth));
}

export const stopAnimations = (...elements) =>
  elements.forEach((el) => el.getAnimations().forEach((a) => a.cancel()));
