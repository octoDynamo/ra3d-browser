// Where the map is looking. A hand on the map moves it directly; a wheel step is a jump of
// 15 %, so the camera glides there instead.
import { approach, toTransform } from './viewport.js';

const GLIDE = 60; // ms in which a glide covers two thirds of the way that is left

/** @param {(view: import('./viewport.js').View) => void} onMove called after every movement */
export function createCamera(world, onMove) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let view = { x: 0, y: 0, scale: 1 }; // what is on screen
  let goal = view; // where it is heading
  let frame = 0;
  let last = 0;

  function show(next) {
    view = next;
    world.style.transform = toTransform(view);
    onMove(view);
  }
  function step(now) {
    // Measured in time, not in frames, so that it feels the same at 60 and 144 Hz.
    const share = 1 - Math.exp(-Math.max(0, now - last) / GLIDE);
    last = now;
    show(approach(view, goal, share));
    frame = view === goal ? 0 : requestAnimationFrame(step);
  }

  return {
    get view() {
      return view;
    },
    get goal() {
      return goal;
    },
    jump(next) {
      cancelAnimationFrame(frame);
      frame = 0;
      goal = next;
      show(next);
    },
    glide(next) {
      if (calm.matches || document.hidden) return this.jump(next);
      goal = next;
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(step);
      }
    },
  };
}
