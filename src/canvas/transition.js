// FLIP: the element already has its full-screen size and is only moved and scaled
// from there. transform runs on the compositor, so a busy page cannot make it stutter.
const DURATION = 220;
const EASING = 'cubic-bezier(0.2, 0, 0, 1)';

/** The transform that makes a box at `from` look like the box at `to`. */
export const computeFlip = (from, to) => ({
  tx: to.x - from.x,
  ty: to.y - from.y,
  scale: to.width / from.width,
});

/** Animates el from rect `from` (where it is laid out) to rect `to`, or back when reversed. */
export async function playFlip(el, from, to, reverse = false) {
  const { tx, ty, scale } = computeFlip(from, to);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frames = [{ transform: 'none' }, { transform: `translate(${tx}px, ${ty}px) scale(${scale})` }];
  // Swapping the frames, not playing backwards, keeps the easing fast-then-soft both ways.
  if (reverse) frames.reverse();
  await el.animate(frames, { duration: reduced ? 0 : DURATION, easing: EASING, fill: 'both' }).finished;
}
