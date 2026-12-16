// Mouse, pen and touchpad on the map. Nothing here changes data: it moves things on screen
// and reports what the person meant.
import { zoomAt } from './viewport.js';
import { moveNode, nodeFor } from './render.js';

export const CLICK_SLOP = 4; // px of hand shake that still count as a click

export function setupPointer(stage, camera, { isBusy, onMapMove, onCardDown, onCardClick, onCardMove, onCardClose }) {
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary || isBusy() || e.target.closest('button')) return;
    const node = nodeFor(e.target.closest('.card')?.dataset.cardId);
    const origin = node && { x: node.card.x, y: node.card.y };
    const start = camera.view;
    let pos = origin;
    let moved = false;
    camera.jump(start); // a hand on the map stops a glide
    if (node) onCardDown(node.card.cardId);

    const move = (ev) => {
      const dx = ev.clientX - e.clientX;
      const dy = ev.clientY - e.clientY;
      if (!moved) {
        if (Math.hypot(dx, dy) < CLICK_SLOP) return;
        moved = true;
        // From here on every move belongs to us, also outside the window. Not earlier: a
        // captured pointer sends its click to the stage instead of to the card.
        stage.setPointerCapture(e.pointerId);
        stage.classList.add('dragging');
        node?.el.classList.add('dragging');
      }
      if (node) {
        pos = { x: origin.x + dx / start.scale, y: origin.y + dy / start.scale };
        moveNode(node.card.cardId, pos);
      } else {
        onMapMove();
        camera.jump({ ...start, x: start.x + dx, y: start.y + dy });
      }
    };
    const end = (ev) => {
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', end);
      stage.removeEventListener('pointercancel', end);
      stage.classList.remove('dragging');
      node?.el.classList.remove('dragging');
      if (!node) return;
      if (ev.type === 'pointercancel') moveNode(node.card.cardId, origin);
      else if (moved) onCardMove(node.card.cardId, pos.x, pos.y);
      else onCardClick(node.card.cardId);
    };
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
  });

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (isBusy()) return;
    // deltaMode has to be read first: Firefox reports pixels for everything if it is not.
    const touchpad = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL;
    const { goal } = camera;
    onMapMove();
    if (touchpad && !e.ctrlKey) camera.jump({ ...goal, x: goal.x - e.deltaX, y: goal.y - e.deltaY });
    else if (touchpad) camera.jump(zoomAt(goal, e.clientX, e.clientY, Math.exp(-e.deltaY * 0.01))); // a pinch
    else camera.glide(zoomAt(goal, e.clientX, e.clientY, Math.exp(-e.deltaY * 0.05)));
  }, { passive: false });

  // The middle button closes a page, as it does on a tab. Without the first listener it
  // would start Firefox's automatic scrolling.
  stage.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault());
  stage.addEventListener('auxclick', (e) => {
    const cardId = e.target.closest('.card')?.dataset.cardId;
    if (e.button === 1 && cardId && !isBusy()) onCardClose(cardId);
  });
}
