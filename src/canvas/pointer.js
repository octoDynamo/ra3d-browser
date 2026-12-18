// Mouse, pen and touchpad on the map. Nothing here changes data: it moves things on screen
// and reports what the person meant.
import { MAX_SCALE, zoomAt } from './viewport.js';
import { moveNode, nodeFor } from './render.js';

export const CLICK_SLOP = 4; // px of hand shake that still count as a click
const THROW_MS = 80; // the speed of a throw is that of the last moments before it
const SLOWEST = 0.15; // px per ms; below that, the hand had stopped
const PUSH = 60; // how much further the fingers have to spread on a card of full size to open it
const GESTURE = 250; // ms without an event end a movement of the fingers

export function setupPointer(stage, camera, { isBusy, isFlying, limit, onMapMove, onCardDown, onCardClick, onCardMoving, onCardMove, onCardClose }) {
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary || isBusy() || e.target.closest('button')) return;
    const node = nodeFor(e.target.closest('.card')?.dataset.cardId);
    const origin = node && { x: node.card.x, y: node.card.y };
    let start = isFlying() ? null : camera.hold(); // a hand on the map stops it
    let pos = origin;
    let trail = []; // the last moments of the hand
    if (node) onCardDown(node.card.cardId);

    const move = (ev) => {
      const dx = ev.clientX - e.clientX;
      const dy = ev.clientY - e.clientY;
      if (!stage.classList.contains('dragging')) {
        if (Math.hypot(dx, dy) < CLICK_SLOP) return;
        start ??= camera.hold(); // it was still on its way out of a page
        // From here on every move belongs to us, also outside the window. Not earlier: a
        // captured pointer sends its click to the stage instead of to the card.
        stage.setPointerCapture(e.pointerId);
        stage.classList.add('dragging');
        node?.el.classList.add('dragging');
      }
      if (node) {
        pos = { x: origin.x + dx / start.scale, y: origin.y + dy / start.scale };
        moveNode(node.card.cardId, pos);
        onCardMoving();
      } else {
        onMapMove();
        camera.jump({ ...start, x: start.x + dx, y: start.y + dy });
        trail = [...trail.filter((p) => ev.timeStamp - p.timeStamp < THROW_MS), ev];
      }
    };
    const end = (ev) => {
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', end);
      stage.removeEventListener('pointercancel', end);
      const moved = stage.classList.contains('dragging');
      stage.classList.remove('dragging');
      node?.el.classList.remove('dragging');
      if (!node) {
        if (ev.type === 'pointerup') letGo(trail.filter((p) => ev.timeStamp - p.timeStamp < THROW_MS));
      } else if (ev.type === 'pointercancel') {
        moveNode(node.card.cardId, origin);
        onCardMoving();
      } else if (moved) onCardMove(node.card.cardId, pos.x, pos.y);
      else onCardClick(node.card.cardId);
    };
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
  });

  function letGo(trail) {
    const [first, last] = [trail[0], trail.at(-1)];
    const ms = last?.timeStamp - first?.timeStamp;
    if (!(ms > 0)) return;
    const [x, y] = [(last.clientX - first.clientX) / ms, (last.clientY - first.clientY) / ms];
    if (Math.hypot(x, y) > SLOWEST) camera.throw(x, y, limit);
  }

  let fingers = -Infinity; // when the touchpad last said something
  let before = false; // that movement began on a page, and is not meant for the map

  // Spreading two fingers goes closer and closer, and at last into the page.
  let push = 0;
  function pinch(e) {
    const { view } = camera;
    const cardId = e.target.closest('.card')?.dataset.cardId;
    const atEnd = cardId && e.deltaY < 0 && view.scale >= MAX_SCALE;
    if (atEnd && push === 0) onCardDown(cardId); // gets the page ready
    push = atEnd ? push - e.deltaY : 0;
    if (push > PUSH) {
      push = 0;
      return onCardClick(cardId);
    }
    onMapMove();
    camera.jump(zoomAt(view, e.clientX, e.clientY, Math.exp(-e.deltaY * 0.01)));
  }

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (isBusy()) return;
    // deltaMode has to be read first: Firefox reports pixels for everything if it is not.
    if (e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) {
      onMapMove();
      return camera.glide(zoomAt(camera.goal, e.clientX, e.clientY, Math.exp(-e.deltaY * 0.05)));
    }
    if (performance.now() - fingers > GESTURE) {
      before = false;
      push = 0;
    }
    fingers = performance.now();
    if (before) return;
    if (e.ctrlKey) return pinch(e);
    const { view } = camera;
    onMapMove();
    camera.jump({ ...view, x: view.x - e.deltaX, y: view.y - e.deltaY });
  }, { passive: false });

  // The middle button closes a page, as it does on a tab. Without the first listener it
  // would start Firefox's automatic scrolling.
  stage.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault());
  stage.addEventListener('auxclick', (e) => {
    const cardId = e.target.closest('.card')?.dataset.cardId;
    if (e.button === 1 && cardId && !isBusy()) onCardClose(cardId);
  });

  return {
    /** The map has come into sight. Fingers that are still moving were meant for the page. */
    arrive() {
      before = true;
      fingers = performance.now();
    },
  };
}
