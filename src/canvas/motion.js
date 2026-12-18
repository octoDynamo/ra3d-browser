// Everything in ra3d moves like a weight on the same kind of spring. It starts at once, lands
// softly and does not bounce. From rest, after t milliseconds,
//
//   (1 + w t) e^(-w t)
//
// of the way is left, where w says how hard the spring pulls. The formula is exact, so it gives
// the same movement at 60 and at 144 pictures a second, and it can go on from any speed: what
// is moving can be caught, thrown, or sent somewhere else without a jerk.

/** @returns {[number, number]} place and speed after `ms` more milliseconds */
export function spring(place, speed, goal, w, ms) {
  const away = place - goal;
  const push = speed + w * away;
  const fade = Math.exp(-w * ms);
  return [goal + (away + push * ms) * fade, (speed - w * push * ms) * fade];
}

/** How long a spring takes until nobody can see it move: w times this is 10. */
const TURNS = 10;
export const pullFor = (duration) => TURNS / duration;

const STEPS = 25;
const way = (share) => 1 - spring(1, 0, 0, pullFor(1), share)[0];
/** The same spring as an easing for CSS and for animate(). The style sheets hold a copy of it,
 *  and tests/motion.test.js compares them. */
export const SPRING = `linear(${Array.from({ length: STEPS + 1 }, (_, i) => +way(i / STEPS).toFixed(3)).join(', ')})`;

/** Has the person asked their system for less movement? */
export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Plays a change of transform, translate, scale or opacity. The compositor can do those alone,
 * so a busy script cannot make them stutter.
 */
export const animate = (el, frames, duration, options = {}) =>
  el.animate(frames, { duration: isCalm() ? 0 : duration, easing: SPRING, fill: 'backwards', ...options });
