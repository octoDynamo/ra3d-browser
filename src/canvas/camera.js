// Where the map is looking. A hand on the map moves it directly. Everything else is a spring
// (see motion.js) that pulls it to its goal: a step of the wheel, a throw, the way to a card.
import { isCalm, pullFor, spring } from './motion.js';
import { TILE } from './ground.js';
import { follow, toTransform } from './viewport.js';

const GLIDE = 360; // ms for a step of the wheel; nine tenths of it are over after 140
const THROW = 2600; // ms for a map that was thrown; it has covered half the way after 180
const DEPTH = 0.35; // the ground is far below: it follows only this share of every movement
const FRAMES = 24; // places of a flight that are calculated; the compositor fills in the rest

const PARTS = ['x', 'y', 'scale'];
const REST = { x: 0, y: 0, scale: 0 };

/** The spring for a whole view. @returns {[View, View]} the view and its speed after `ms` */
function springView(view, speed, goal, pull, ms) {
  const [next, nextSpeed] = [{}, {}];
  for (const part of PARTS) [next[part], nextSpeed[part]] = spring(view[part], speed[part], goal[part], pull, ms);
  return [next, nextSpeed];
}

/**
 * @param {HTMLElement} world the sheet that the cards lie on
 * @param {HTMLElement} ground the grid far below it
 * @param {(view: import('./viewport.js').View) => void} onLook called whenever the map is, or is
 *   about to be, looked at like this
 */
export function createCamera(world, ground, onLook) {
  let view = { x: 0, y: 0, scale: 1 }; // what is on screen
  let speed = REST; // how fast that changes, per ms
  let goal = view; // where it is heading
  let pull = 0; // how hard the spring pulls
  let far = view; // the view of the ground
  let frame = 0;
  let last = 0;
  let flight = null; // a long way that the compositor plays

  function show(next) {
    far = follow(far, view, next, DEPTH);
    // The grid repeats, so it never has to move by more than one square.
    far = { x: far.x % (TILE * far.scale), y: far.y % (TILE * far.scale), scale: far.scale };
    view = next;
    world.style.transform = toTransform(view);
    ground.style.transform = toTransform(far);
    onLook(view);
  }
  /** Ends whatever moves the map. It stays where it is now, and `speed` says how fast it was. */
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!flight) return;
    const { from, fromSpeed, to, moves, watch, resolve } = flight;
    const landed = moves[0].playState === 'finished';
    const [now, nowSpeed] = landed ? [to, REST] : springView(from, fromSpeed, to, pull, Number(moves[0].currentTime ?? 0));
    flight = null;
    clearTimeout(watch);
    show(now);
    speed = nowSpeed;
    moves.forEach((move) => move.cancel());
    resolve();
  }
  function step(now) {
    const ms = Math.min(50, Math.max(0, now - last)); // after a hiccup it goes on from here
    last = now;
    const [next, nextSpeed] = springView(view, speed, goal, pull, ms);
    const near = Math.hypot(goal.x - next.x, goal.y - next.y) < 0.3 && Math.abs(goal.scale / next.scale - 1) < 0.0005;
    const slow = Math.hypot(nextSpeed.x, nextSpeed.y) < 0.02;
    speed = near && slow ? REST : nextSpeed;
    show(near && slow ? goal : next);
    frame = near && slow ? 0 : requestAnimationFrame(step);
  }
  function go(next, duration) {
    goal = next;
    pull = pullFor(duration);
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  return {
    get view() {
      return view;
    },
    get goal() {
      return goal;
    },
    /** Stops it, as a hand does, also in the middle of a flight. @returns the view */
    hold() {
      stop();
      speed = REST;
      goal = view;
      return view;
    },
    /** There at once, and still. */
    jump(next) {
      stop();
      speed = REST;
      goal = next;
      show(next);
    },
    /** There with a spring. It can be called again on the way, and nothing jerks. */
    glide(next) {
      if (isCalm() || document.hidden) return this.jump(next);
      if (flight) stop();
      go(next, GLIDE);
    },
    /**
     * Lets go of the map while it moves with this speed, in px per ms. It slows down by itself.
     * @param {(view: View) => View} limit moves a goal to where the map may end up
     */
    throw(speedX, speedY, limit) {
      const way = 1 / pullFor(THROW); // how far it gets for every px per ms
      const next = limit({ x: view.x + speedX * way, y: view.y + speedY * way, scale: view.scale });
      if (isCalm()) return this.jump(next);
      stop();
      speed = { x: speedX, y: speedY, scale: 0 };
      go(next, THROW);
    },
    /**
     * A long way in one go, such as from a page to the whole map. It is calculated in advance
     * and played by the compositor, so that a busy script cannot make it stutter.
     * @returns {Promise<void>} when it got there, or something else took over
     */
    fly(to, duration) {
      stop();
      const [from, fromSpeed, farFrom] = [view, speed, far];
      const ms = isCalm() ? 0 : duration;
      pull = pullFor(duration);
      goal = to;
      const views = Array.from({ length: FRAMES + 1 }, (_, i) =>
        i === FRAMES ? to : springView(from, fromSpeed, to, pull, (i / FRAMES) * ms)[0]);
      const play = (el, frames) =>
        el.animate(frames.map((v) => ({ transform: toTransform(v) })), { duration: ms, fill: 'both' });
      if (to.scale < from.scale) onLook(to); // everything that comes into sight has to be there
      return new Promise((resolve) => {
        const moves = [play(world, views), play(ground, views.map((v) => follow(farFrom, from, v, DEPTH)))];
        // Firefox plays nothing in a minimised window, and whoever waits here must not be stuck.
        const watch = setTimeout(() => this.jump(to), ms + 300);
        flight = { from, fromSpeed, to, moves, watch, resolve };
        moves[0].finished.then(stop, () => {}); // it was cancelled, which stop() does itself
      });
    },
  };
}
